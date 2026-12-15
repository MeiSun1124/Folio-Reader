import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'
import { searchSections } from './search'
const db = new DatabaseSync(workerData.file, { readOnly: true })
try {
  parentPort?.postMessage({ hits: searchSections(db, workerData.id, workerData.query) })
} catch (e) {
  parentPort?.postMessage({ error: e instanceof Error ? e.message : '全文搜索失败' })
} finally {
  db.close()
}
