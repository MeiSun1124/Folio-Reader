import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Prefs } from '../model'
import { api, errText } from '../ui'
import {
  aiPresets,
  aiEndpoint,
  endpoint,
  engines,
  profileFor,
  type AIKind,
  type AIProfile,
  type Engine,
  type LanguagePrefs,
  type InstallState,
} from '../services/language'
type Service = AIKind | 'google' | 'deepl' | 'libre'

function Secret({
  service,
  base,
  notify,
}: {
  service: Service
  base: string
  notify: (s: string) => void
}) {
  const [key, setKey] = useState(''),
    [has, setHas] = useState(false)
  useEffect(() => {
    let active = true
    api
      .call('serviceStatus', service)
      .then((v) => {
        if (active) setHas(v)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [service, base])
  async function save(value: string) {
    try {
      await api.call('serviceKey', { service, base, key: value })
      setKey('')
      setHas(!!value)
      notify(value ? '凭据已加密保存' : '已移除此地址的凭据')
    } catch (e) {
      notify(errText(e))
    }
  }
  return (
    <div>
      <label>
        API Key · {has ? '已配置' : '未配置'}
        <input
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="保存到 macOS 安全凭据存储"
        />
      </label>
      <div className="actions">
        <button disabled={!key.trim() || !base} onClick={() => save(key.trim())}>
          保存密钥
        </button>
        {has && <button onClick={() => save('')}>移除密钥</button>}
      </div>
    </div>
  )
}
export function LanguageSettings({
  p,
  set,
  notify,
}: {
  p: Prefs
  set: (v: Partial<Prefs>) => void
  notify: (s: string) => void
}) {
  const l = p.language,
    k = l.ai,
    profile = profileFor(p)
  const change = (v: Partial<LanguagePrefs>) => set({ language: { ...l, ...v } })
  const edit = (v: Partial<AIProfile>) =>
    change({ profiles: { ...l.profiles, [k]: { ...profile, ...v } } })
  const [dict, setDict] = useState({ version: '', size: 0 }),
    [model, setModel] = useState<InstallState | null>(null)
  const [usage, setUsage] = useState({ count: 0, input: 0, output: 0, characters: 0 }),
    [cache, setCache] = useState(0)
  const [service, setService] = useState<'google' | 'deepl' | 'libre'>('google'),
    [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState(false),
    [remove, setRemove] = useState(false),
    [status, setStatus] = useState('')
  const run = async (fn: () => Promise<void>) => {
    setStatus('')
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      setStatus(errText(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void Promise.all([
      api.call('dictionaryInfo', null).then(setDict),
      api.call('modelStatus', null).then(setModel),
      api.call('cacheCount', null).then(setCache),
      api.call('usage', null).then(setUsage),
    ]).catch((e) => setStatus(errText(e)))
  }, [])
  const modelRequest = useRef(0)
  useLayoutEffect(() => {
    setModels([])
    setStatus('')
    return () => {
      modelRequest.current++
    }
  }, [k, profile.base])
  let base = '',
    cloudBase = ''
  try {
    base = aiEndpoint(k, profile)
  } catch {}
  try {
    cloudBase =
      service === 'google'
        ? 'https://translation.googleapis.com/language/translate/v2'
        : service === 'deepl'
          ? l.deeplTier === 'free'
            ? 'https://api-free.deepl.com/v2'
            : 'https://api.deepl.com/v2'
          : endpoint(l.libreUrl)
  } catch {}
  const cost =
    (usage.input * l.inputRate + usage.output * l.outputRate + usage.characters * l.charRate) /
    1000000
  return (
    <div className="form languageSettings">
      <h3>词典</h3>
      <p>
        内置英汉、英英索引 · {dict.version || '校验中'}{' '}
        {dict.size > 0 && ' · ' + (dict.size / 1024 ** 2).toFixed(1) + ' MiB'}。随 Folio 更新。
      </p>
      <label>
        <input
          type="checkbox"
          checked={l.online}
          onChange={(e) =>
            change({
              online: e.target.checked,
              dictionary: e.target.checked ? l.dictionary : 'local',
            })
          }
        />
        启用 English Wiktionary 在线查询
      </label>
      <label>
        默认查词方式
        <select
          value={l.dictionary}
          onChange={(e) => change({ dictionary: e.target.value as LanguagePrefs['dictionary'] })}
        >
          <option value="local">仅本地词典</option>
          <option disabled={!l.online} value="online">
            仅在线词典
          </option>
          <option disabled={!l.online} value="both">
            本地与在线联合查询
          </option>
        </select>
      </label>
      <h3>翻译</h3>
      <label>
        默认翻译引擎
        <select value={l.engine} onChange={(e) => change({ engine: e.target.value as Engine })}>
          {Object.entries(engines).map(([v, s]) => (
            <option key={v} value={v}>
              {s}
            </option>
          ))}
        </select>
      </label>
      {model && (
        <>
          <p>
            OPUS-MT 英译简中 · Argos 1.9 · CC BY 4.0
            <br />
            {model.installed ? '已安装' : '待安装'} · {(model.size / 1024 ** 2).toFixed(1)} MiB ·
            安装文件随应用提供
          </p>
          <div className="actions">
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const timer = setInterval(
                    () => void api.call('modelStatus', null).then(setModel),
                    120,
                  )
                  try {
                    await api.call('modelInstall', null)
                    setModel(await api.call('modelStatus', null))
                    setStatus('模型文件已逐项校验')
                  } finally {
                    clearInterval(timer)
                  }
                })
              }
            >
              {model.installed ? '校验并修复模型' : '安装本地模型'}
            </button>
            {model.installed && (
              <button disabled={busy} onClick={() => setRemove(true)}>
                移除本地模型
              </button>
            )}
          </div>
          {model.installing && <progress max={model.size} value={model.progress} />}
          {remove && (
            <p>
              移除已安装的模型副本？之后可以离线重新安装。{' '}
              <button
                onClick={() =>
                  run(async () => {
                    await api.call('modelRemove', null)
                    setModel(await api.call('modelStatus', null))
                    setRemove(false)
                  })
                }
              >
                确认移除
              </button>
              <button onClick={() => setRemove(false)}>保留</button>
            </p>
          )}
        </>
      )}
      <label>
        增强翻译服务
        <select value={service} onChange={(e) => setService(e.target.value as typeof service)}>
          {(['google', 'deepl', 'libre'] as const).map((k) => (
            <option key={k} value={k}>
              {engines[k]}
            </option>
          ))}
        </select>
      </label>
      {service === 'deepl' && (
        <>
          <label>
            DeepL 端点
            <select
              value={l.deeplTier}
              onChange={(e) => change({ deeplTier: e.target.value as LanguagePrefs['deeplTier'] })}
            >
              <option value="free">API Free</option>
              <option value="pro">API Pro</option>
            </select>
          </label>
          <label>
            翻译模型
            <select
              value={l.deeplModel}
              onChange={(e) =>
                change({ deeplModel: e.target.value as LanguagePrefs['deeplModel'] })
              }
            >
              {[
                'default',
                'latency_optimized',
                'prefer_quality_optimized',
                'quality_optimized',
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </>
      )}
      {service === 'google' && (
        <p>
          Cloud Translation Basic v2 · NMT · 使用已启用 Cloud Translation API 的 Google Cloud 密钥。
        </p>
      )}
      {service === 'libre' && (
        <label>
          LibreTranslate 服务地址
          <input value={l.libreUrl} onChange={(e) => change({ libreUrl: e.target.value })} />
        </label>
      )}
      <Secret key={service + cloudBase} service={service} base={cloudBase} notify={notify} />
      <button
        disabled={busy || !cloudBase}
        onClick={() => run(async () => setStatus(await api.call('translationTest', service)))}
      >
        测试翻译服务连接
      </button>
      <h3>AI 服务</h3>
      <label>
        AI 服务商
        <select value={k} onChange={(e) => change({ ai: e.target.value as AIKind })}>
          {Object.entries(aiPresets).map(([v, s]) => (
            <option key={v} value={v}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        服务商名称
        <input value={profile.name} onChange={(e) => edit({ name: e.target.value })} />
      </label>
      <label>
        API Base URL
        <input
          readOnly={!['ollama', 'custom'].includes(k)}
          value={profile.base}
          onChange={(e) => edit({ base: e.target.value })}
        />
      </label>
      <Secret key={k + base} service={k} base={base} notify={notify} />
      <label>
        模型 ID
        <input
          list="folio-ai-models"
          value={profile.model}
          onChange={(e) => edit({ model: e.target.value })}
          placeholder="可手动填写服务商的模型 ID"
        />
      </label>
      <datalist id="folio-ai-models">
        {models.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </datalist>
      <div className="actions">
        <button
          disabled={busy || !base}
          onClick={() =>
            run(async () => {
              const request = ++modelRequest.current
              try {
                const ids = await api.call('models', null)
                if (request === modelRequest.current) {
                  setModels(ids)
                  setStatus('已获取 ' + ids.length + ' 个可用模型')
                }
              } catch (err) {
                if (request === modelRequest.current) throw err
              }
            })
          }
        >
          获取模型列表
        </button>
        <button
          disabled={busy || !base}
          onClick={() =>
            run(async () => setStatus('连接成功 · ' + (await api.call('testKey', null))))
          }
        >
          测试 AI 连接
        </button>
      </div>
      <label>
        请求超时（秒）
        <input
          type="number"
          min="5"
          max="600"
          value={profile.timeout}
          onChange={(e) => edit({ timeout: Math.min(600, Math.max(5, +e.target.value)) })}
        />
      </label>
      <label>
        最大输出 tokens
        <input
          type="number"
          min="1"
          max="131072"
          value={profile.maxOutput}
          onChange={(e) => edit({ maxOutput: Math.max(1, Math.min(131072, +e.target.value)) })}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={profile.stream}
          onChange={(e) => edit({ stream: e.target.checked })}
        />
        流式输出
      </label>
      {
        <label>
          推理模式（按模型支持选择）
          <select
            value={profile.thinking}
            onChange={(e) => edit({ thinking: e.target.value as AIProfile['thinking'] })}
          >
            <option value="default">服务默认</option>
            {(['openai', 'ollama', 'custom'].includes(k)
              ? ['low', 'medium', 'high']
              : ['enabled', 'disabled']
            ).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      }
      <label>
        <input
          type="checkbox"
          checked={l.autoContext}
          onChange={(e) => change({ autoContext: e.target.checked })}
        />
        查词后自动发送选区和所选上下文给 AI（云端可能计费）
      </label>
      <label>
        每日云端请求上限
        <input
          type="number"
          min="0"
          max="10000"
          value={p.limit}
          onChange={(e) =>
            set({ limit: Math.min(10000, Math.max(0, Math.trunc(+e.target.value))) })
          }
        />
      </label>
      <p>
        今天 {usage.count} 次云端请求，已报告 {usage.input} 输入 / {usage.output} 输出 tokens，翻译{' '}
        {usage.characters} 字符（含本机估算）。提供商可能按账户、地区或套餐分别计费。
      </p>
      <details>
        <summary>费用估算</summary>
        <p>按你填写的统一美元单价估算今天的用量。服务商账单以账户实际计费为准。</p>
        {(
          [
            ['inputRate', '每百万输入 tokens'],
            ['outputRate', '每百万输出 tokens'],
            ['charRate', '每百万翻译字符'],
          ] as const
        ).map(([field, label]) => (
          <label key={field}>
            {label}
            <input
              type="number"
              min="0"
              step="0.01"
              value={l[field]}
              onChange={(e) => change({ [field]: Math.max(0, Math.min(100000, +e.target.value)) })}
            />
          </label>
        ))}
        <p>
          {l.inputRate || l.outputRate || l.charRate
            ? '估算 US$ ' + cost.toFixed(4) + '（未填写的单价按零计算）'
            : '填写服务商单价后显示估算。'}
        </p>
      </details>
      <button
        disabled={busy || !cache}
        onClick={() =>
          run(async () => {
            await api.call('clearLanguageCache', null)
            setCache(await api.call('cacheCount', null))
            setStatus('查词、翻译和语境缓存已清理')
          })
        }
      >
        清理语言缓存（{cache}）
      </button>
      {status && <p role="status">{status}</p>}
    </div>
  )
}
