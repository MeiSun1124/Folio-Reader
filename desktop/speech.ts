import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { promisify } from 'node:util'
export class Speech {
  private child: ChildProcessWithoutNullStreams | null = null
  private available: { name: string; lang: string }[] = []
  async voices() {
    if (!this.available.length) {
      const { stdout } = await promisify(execFile)('/usr/bin/say', ['-v', '?'], {
        timeout: 6000,
        maxBuffer: 1000000,
      })
      this.available = stdout
        .split('\n')
        .map((s) => s.match(/^(.*?)\s+([a-z]{2,3}[_-][A-Za-z_]+)\s+#/))
        .filter((m) => m !== null)
        .map((m) => ({ name: m[1].trim(), lang: m[2].replaceAll('_', '-') }))
    }
    return this.available
  }
  async say(text: string, voice: string, rate: number) {
    this.control('停止')
    const voices = await this.voices()
    if (voice && !voices.some((v) => v.name === voice)) throw Error('此语音未安装')
    const args = ['-r', String(Math.round(180 * rate))]
    if (voice) args.push('-v', voice)
    await new Promise<void>((resolve, reject) => {
      const child = spawn('/usr/bin/say', args, { stdio: 'pipe' })
      this.child = child
      child.stderr.resume()
      child.stdout.resume()
      child.stdin.on('error', () => {})
      child.once('error', reject)
      child.once('close', (code, signal) => {
        if (this.child === child) this.child = null
        if (!signal && code) reject(Error('系统朗读未完成'))
        else resolve()
      })
      child.stdin.end(text)
    })
  }
  control(op: string) {
    if (op === '暂停') this.child?.kill('SIGSTOP')
    else if (op === '继续') this.child?.kill('SIGCONT')
    else {
      this.child?.kill('SIGCONT')
      this.child?.kill('SIGTERM')
      this.child = null
    }
  }
}
