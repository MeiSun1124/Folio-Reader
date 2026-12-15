import { Worker } from 'node:worker_threads'
import path from 'node:path'
export function readLegacyWord(file: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'identify-worker.cjs'), {
      workerData: { file, extract: true },
      resourceLimits: { maxOldGenerationSizeMb: 320 },
    })
    const finish = (err?: Error, text?: string) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      void worker.terminate()
      if (err) reject(err)
      else resolve(text || '')
    }
    const abort = () => finish(Error('已取消')),
      timer = setTimeout(() => finish(Error('DOC 正文解析超时')), 55000)
    worker.once('error', (e) => finish(e instanceof Error ? e : Error(String(e))))
    worker.once('message', (v) => (v.error ? finish(Error(v.error)) : finish(undefined, v.text)))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}
