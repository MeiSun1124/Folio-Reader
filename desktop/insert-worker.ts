import { parentPort, workerData } from 'node:worker_threads'
import { Library } from './db'
const { root, id, hash, format, parsed, files } = workerData,
  lib = new Library(root)
try {
  lib.insert(id, hash, format, parsed, files)
  parentPort?.postMessage({ ok: true })
} catch (e) {
  parentPort?.postMessage({ error: e instanceof Error ? e.message : '书库写入失败' })
} finally {
  lib.db.close()
}
