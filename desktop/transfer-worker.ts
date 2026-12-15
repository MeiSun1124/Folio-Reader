import { parentPort, workerData } from 'node:worker_threads'
import { stageRestore, writeBackup } from './backup'
const d = workerData
const job =
  d.mode === 'backup'
    ? writeBackup(d.current, d.file, d.files)
    : stageRestore(d.file, d.base, d.current)
job
  .then((value) => parentPort?.postMessage({ value }))
  .catch((e) => parentPort?.postMessage({ error: e.message }))
