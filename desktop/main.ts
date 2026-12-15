import { defaultCategories } from '../src/model'
import { app, BrowserWindow, dialog, ipcMain, Menu, clipboard, shell } from 'electron'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { mkdir, rm } from 'node:fs/promises'
import { calls, navigationSchema, type Operation } from '../src/contracts'
import { Library } from './db'
import { Assistant } from './ai'
import { lookup, dictionaryInfo } from './dictionary'
import { Translations, jsonRequest } from './translation'
import { LocalTranslation } from './local-translation'
import { address } from './service-access'
import { Imports, parseInWindow } from './importer'
import { Speech } from './speech'
import { Transfer, activeRoot } from './transfer'
import { pulse, metrics } from './analytics'
import { readDocument, recoverImports, verifySources } from './files'
import { dataRoot, installProtocol, newWindow, origin } from './window'
if (process.env.FOLIO_DATA_DIR) app.setPath('userData', process.env.FOLIO_DATA_DIR)
app.setName('Folio')
if (!app.requestSingleInstanceLock()) app.quit()
let win: BrowserWindow
app.on('second-instance', () => {
  if (win && !win.isDestroyed()) {
    win.show()
    win.focus()
  }
})
app.whenReady().then(async () => {
  installProtocol()
  await mkdir(dataRoot(), { recursive: true, mode: 0o700 })
  const lib = new Library(await activeRoot(dataRoot()))
  await recoverImports(lib)
  win = newWindow()
  const imports = new Imports(lib, win),
    assistant = new Assistant(lib, win),
    speech = new Speech(),
    transfer = new Transfer(lib, dataRoot(), win)
  const translation = new Translations(
    lib,
    assistant,
    new LocalTranslation(
      path.join(__dirname, '../resources/translation'),
      path.join(app.getPath('userData'), 'language-models'),
    ),
  )
  const dictionaryJobs = new Map<string, AbortController>()
  const languageCache =
    "(id LIKE 'translation:%' OR id LIKE 'context:%' OR id LIKE '[\"dictionary-v%')"
  const navigationJobs = new Map<string, Promise<void>>()
  function ensureNavigation(id: string) {
    if (lib.navigation(id)) return
    const root = lib.root,
      key = root + '/' + id,
      existing = navigationJobs.get(key)
    if (existing) return existing
    const file = lib.db
      .prepare(
        "SELECT f.name FROM books b JOIN book_files f ON b.id=f.book_id WHERE b.id=? AND b.format='EPUB' AND f.role='original'",
      )
      .get(id)
    if (file?.name !== 'original.epub') return
    const task = (async () => {
      await verifySources(lib, id)
      const parsed = await parseInWindow(
        path.join(root, 'files', id, 'original.epub'),
        'EPUB',
        'original.epub',
        new AbortController().signal,
        () => {},
      )
      if ('pdf' in parsed || !parsed.navigation || lib.root !== root) return
      // The old text and IDs remain authoritative even after changes to the EPUB parser.
      const toc = lib.contents(id)
      if (
        toc.length !== parsed.sections.length ||
        parsed.sections.some((s, i) => {
          if (s.key !== toc[i].key) return true
          const original = lib.section(id, i)
          return (
            s.blocks.length !== original.blocks.length ||
            s.blocks.some(
              (b, j) => b.id !== original.blocks[j].id || b.text !== original.blocks[j].text,
            )
          )
        })
      )
        throw Error('原文章节结构已变化')
      const navigation = navigationSchema.parse(parsed.navigation)
      lib.tx(() => lib.installNavigation(id, navigation))
    })()
      .catch((e) => {
        console.warn('旧书保留分段导航：', e.message)
      })
      .finally(() => navigationJobs.delete(key))
    navigationJobs.set(key, task)
    return task
  }
  let cancelSearch: (() => void) | undefined
  function searchBook(id: string, query: string) {
    cancelSearch?.()
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'search-worker.cjs'), {
        workerData: { file: path.join(lib.root, 'folio.sqlite'), id, query },
      })
      const cancel = () => {
        resolve([])
        void worker.terminate()
      }
      cancelSearch = cancel
      worker.once('message', (value) =>
        value.error ? reject(Error(value.error)) : resolve(value.hits),
      )
      worker.once('error', reject)
      worker.once('exit', (code) => {
        if (cancelSearch === cancel) cancelSearch = undefined
        if (code) reject(Error('搜索进程已退出'))
      })
    })
  }
  const trusted = (e: Electron.IpcMainInvokeEvent) => {
    if (
      e.sender !== win.webContents ||
      e.senderFrame !== e.sender.mainFrame ||
      e.senderFrame.url !== origin + '/index.html'
    )
      throw Error('请求来源无效')
  }
  // Teardown cannot await renderer IPC. Restrict the synchronous path to the two position writes.
  ipcMain.on('folio:flush', (event, op, raw) => {
    try {
      trusted(event)
      if (transfer.busy) throw Error('书库正在备份或恢复')
      if (op === 'saveGuide') {
        const { id, anchor } = calls.saveGuide.parse(raw)
        lib.saveGuide(id, anchor)
      } else if (op === 'position') {
        const { id, place } = calls.position.parse(raw)
        lib.position(id, place)
      } else throw Error('未知保存操作')
      event.returnValue = null
    } catch (error) {
      event.returnValue = error instanceof Error ? error.message : '保存失败'
    }
  })
  ipcMain.handle('folio:pick', async (e) => {
    trusted(e)
    if (transfer.busy) throw Error('书库正在备份或恢复')
    const picked = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '阅读文档',
          extensions: [
            'epub',
            'mobi',
            'azw3',
            'fb2',
            'txt',
            'md',
            'markdown',
            'pdf',
            'docx',
            'doc',
            'pptx',
          ],
        },
      ],
    })
    if (!picked.canceled) imports.queue(picked.filePaths)
  })
  ipcMain.handle('folio:drop', (e, files) => {
    trusted(e)
    if (transfer.busy) throw Error('书库正在备份或恢复')
    if (
      !Array.isArray(files) ||
      files.length > 200 ||
      !files.every((p) => typeof p === 'string' && path.isAbsolute(p))
    )
      throw Error('文件选择无效')
    imports.queue(files)
  })
  ipcMain.handle('folio:call', async (e, op: Operation, raw: unknown) => {
    trusted(e)
    if (!Object.hasOwn(calls, op)) throw Error('未知操作')
    const input = calls[op].parse(raw)
    return route(op, input)
  })
  async function route(op: Operation, v: any) {
    if (
      transfer.busy &&
      ![
        'list',
        'categoryCatalog',
        'prefs',
        'usage',
        'keyStatus',
        'metrics',
        'entries',
        'messages',
        'fullscreen',
      ].includes(op)
    )
      throw Error('正在备份或恢复，请稍后重试')
    switch (op) {
      case 'voices':
        return speech.voices()
      case 'speak':
        return speech.say(v.text, v.voice, v.rate)
      case 'speechControl':
        return speech.control(v)
      case 'pulse':
        return pulse(lib, v.id, v.seconds, v.words)
      case 'metrics':
        return metrics(lib)
      case 'transfer':
        if (imports.running.size || assistant.busy() || translation.busy || dictionaryJobs.size)
          throw Error('请等待导入或 AI 生成结束再操作书库')
        return transfer.perform(v.type, v.files)
      case 'openMedia': {
        const media = lib.db.prepare('SELECT detail FROM media_links WHERE id=?').get(v)
        const url = new URL(JSON.parse(String(media?.detail || '{}'))['观看链接'])
        if (url.protocol !== 'https:' || url.username || url.password)
          throw Error('请输入有效的 HTTPS 观看链接')
        return shell.openExternal(url.href)
      }
      case 'lookup': {
        const mode = v.mode || (v.online ? 'online' : 'local')
        const request = v.request || crypto.randomUUID(),
          ctrl = new AbortController()
        dictionaryJobs.set(request, ctrl)
        let value
        try {
          if (mode !== 'local') {
            if (!lib.prefs().language.online) throw Error('在线词典已在设置中关闭')
            await assistant.access.consent(
              'English Wiktionary',
              'https://en.wiktionary.org',
              '在线查词',
              '仅发送查询框中的单词或短语，以取得释义和完整词条。',
            )
          }
          ctrl.signal.throwIfAborted()
          value = await lookup(lib, v.term, mode, !!v.manual, ctrl.signal)
        } finally {
          dictionaryJobs.delete(request)
        }
        if (!v.book) return value
        const k = 'query-count:' + v.book + ':' + value.lemma.toLowerCase(),
          prev = lib.db.prepare('SELECT body FROM dictionary_cache WHERE id=?').get(k),
          queries = Number(prev?.body || 0) + 1
        lib.db
          .prepare('INSERT OR REPLACE INTO dictionary_cache VALUES(?,?,?)')
          .run(k, String(queries), Date.now())
        lib.db
          .prepare(
            "UPDATE vocabulary SET detail=json_set(detail,'$.查询次数',?),updated=? WHERE book_id=? AND lower(coalesce(nullif(json_extract(detail,'$.原形'),''),body))=lower(?)",
          )
          .run(String(queries), Date.now(), v.book, value.lemma)
        return { ...value, queries }
      }
      case 'translate':
        return translation.run(v.id, v.text, v.engine, v.force)
      case 'cancelLanguage':
        dictionaryJobs.get(v)?.abort()
        return translation.cancel(v)
      case 'dictionaryInfo':
        return dictionaryInfo()
      case 'modelStatus':
        return translation.local.status()
      case 'modelInstall':
        return translation.local.install()
      case 'modelRemove':
        if (translation.busy) throw Error('请先取消正在执行的翻译')
        return translation.local.remove()
      case 'serviceKey':
        return assistant.access.save(v.service, v.base, v.key)
      case 'serviceStatus':
        return assistant.access.has(v, address(lib.prefs(), v))
      case 'models':
        return assistant.models()
      case 'cacheCount':
        return Number(
          lib.db.prepare('SELECT count(*) n FROM dictionary_cache WHERE ' + languageCache).get()?.n,
        )
      case 'clearLanguageCache':
        if (translation.busy || assistant.busy() || dictionaryJobs.size)
          throw Error('请先完成语言服务请求')
        lib.db.prepare('DELETE FROM dictionary_cache WHERE ' + languageCache).run()
        return
      case 'translationTest': {
        const base = address(lib.prefs(), v),
          key = await assistant.access.key(v, base)
        await assistant.access.consent(
          v,
          base,
          '测试翻译服务连接',
          '仅请求支持的语言或账户用量，向此地址提交其专用凭据。',
        )
        const url =
          v === 'google'
            ? base + '/languages'
            : v === 'deepl'
              ? base + '/usage'
              : base + '/languages'
        const headers: Record<string, string> =
          v === 'google'
            ? { 'X-Goog-Api-Key': key }
            : v === 'deepl'
              ? { Authorization: 'DeepL-Auth-Key ' + key }
              : {}
        const data = await jsonRequest(url, { headers, signal: AbortSignal.timeout(12000) })
        if (
          v === 'deepl'
            ? !('character_count' in data || 'products' in data)
            : !Array.isArray(v === 'google' ? data?.data?.languages : data)
        )
          throw Error('服务响应无法识别')
        return v === 'libre' ? '语言目录可用；翻译权限须在实际翻译时验证' : '官方接口连接成功'
      }
      case 'keyStatus':
        return assistant.configured()
      case 'setKey':
        return assistant.setKey(v)
      case 'testKey':
        return assistant.test()
      case 'usage':
        return assistant.usage()
      case 'messages':
        return assistant.messages(v)
      case 'send':
        return assistant.send(v.id, v.prompt, !!v.contextKey)
      case 'stop':
        return assistant.stop(v)
      case 'web':
        return assistant.handoff(v.prompt)
      case 'sample':
        imports.queue([path.join(__dirname, '../resources/Tide Notes.epub')])
        return
      case 'list':
        for (const b of lib.db
          .prepare(
            "SELECT id FROM books WHERE format='EPUB' AND archived=0 AND id NOT IN (SELECT book_id FROM book_navigation)",
          )
          .all())
          await ensureNavigation(String(b.id))
        return lib.list()
      case 'detail':
        await verifySources(lib, v)
        await ensureNavigation(v)
        return lib.detail(v)
      case 'section':
        return lib.section(v.id, v.index)
      case 'file':
        return readDocument(lib, v)
      case 'deleteBook': {
        const book = lib.list().find((b) => b.id === v.id)
        if (!book) return false
        const answer = await dialog.showMessageBox(win, {
          type: 'warning',
          message: v.keep
            ? '将《' + book.title + '》移出书架？'
            : '永久删除《' + book.title + '》及全部学习记录？',
          detail: v.keep
            ? '已管理的文件与学习记录会保留。导入同一原件可以恢复到书架。'
            : '将删除本应用托管的副本和关联记录。导入时使用的外部源文件会保留。',
          buttons: ['取消', v.keep ? '移出书架' : '永久删除'],
          defaultId: 0,
          cancelId: 0,
        })
        if (answer.response !== 1) return false
        if (v.keep) lib.db.prepare('UPDATE books SET archived=1 WHERE id=?').run(v.id)
        else {
          assistant.stop(v.id)
          lib.db.prepare('DELETE FROM books WHERE id=?').run(v.id)
          await rm(path.join(lib.root, 'files', v.id), { recursive: true, force: true })
        }
        return true
      }
      case 'saveGuide':
        return lib.saveGuide(v.id, v.anchor)
      case 'categoryCatalog':
        return lib.categoryCatalog()
      case 'position':
        return lib.position(v.id, v.place)
      case 'prefs':
        return lib.prefs()
      case 'savePrefs':
        return lib.savePrefs(v)
      case 'categories':
        return lib.categories()
      case 'category':
        return lib.category(v.action, v.name, v.value || '')
      case 'editBook':
        return lib.metadata(v)
      case 'undoHighlight':
        return lib.undoHighlight(v.book, v.token)
      case 'metadata': {
        const b = lib.list().find((b) => b.id === v.id)
        if (!b) throw Error('书籍不存在')
        return lib.tx(() => {
          if (
            v.field === 'category' &&
            v.value &&
            ![...defaultCategories, ...lib.categories()].includes(v.value)
          )
            lib.db.prepare('INSERT INTO categories VALUES(?)').run(v.value)
          if (v.field === 'collection') {
            lib.db.prepare('DELETE FROM book_collections WHERE book_id=?').run(v.id)
            if (v.value)
              lib.db.prepare('INSERT INTO book_collections VALUES(?,?)').run(v.id, v.value)
          }
          lib.db
            .prepare('UPDATE books SET ' + v.field + '=? WHERE id=?')
            .run(
              v.field === 'favorite'
                ? Number(v.value === '1')
                : v.value || (v.field === 'category' ? '未分类' : ''),
              v.id,
            )
        })
      }
      case 'search':
        return searchBook(v.id, v.query)
      case 'entries':
        return lib.entries()
      case 'saveEntry':
        return lib.saveEntry(
          v.kind,
          v.id,
          v.book,
          v.anchor,
          v.body,
          v.color,
          v.tags,
          v.detail,
          v.parent,
        )
      case 'removeEntry':
        if (v.kind === 'highlights') return lib.removeHighlight(v.id)
        lib.db.prepare('DELETE FROM ' + v.kind + ' WHERE id=?').run(v.id)
        return
      case 'cancel':
        imports.running.get(v)?.abort()
        return
      case 'fullscreen':
        win.setFullScreen(!win.isFullScreen())
        return
      case 'copy':
        return clipboard.writeText(v)
      default:
        throw Error('此功能尚未启用')
    }
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
  )
  await win.loadURL(origin + '/index.html')
  app.on('before-quit', () => {
    speech.control('停止')
    assistant.stopAll()
    translation.stopAll()
    for (const job of dictionaryJobs.values()) job.abort()
    for (const c of imports.running.values()) c.abort()
  })
})
app.on('window-all-closed', () => app.quit())
