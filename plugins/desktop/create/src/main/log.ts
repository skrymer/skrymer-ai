import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs"
import { dirname } from "node:path"

/**
 * How big a log file grows before it is moved aside, how many files are kept, the current one
 * among them, and how long, or how much, a write is held in memory before it goes to disk.
 */
export const LOG_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  keep: 3,
  flushMs: 250,
  flushBytes: 64 * 1024,
}

/**
 * An append-only log at [path] that moves a full file aside, as path.1, path.2, and so on, keeping
 * [keep] files in all; a file is moved on the first write after it reached [maxBytes]. Writes are
 * held in memory and go to disk together, [flushMs] after the first or once [flushBytes] are held,
 * so a chatty backend doesn't block the main process on every chunk; what is held is flushed
 * synchronously on close and when the process exits, a crash included, as sonic-boom, pino's
 * writer, does (https://github.com/pinojs/sonic-boom#readme). The file is opened synchronously, so
 * a rename always moves the file being written.
 */
export class RotatingLog {
  readonly path: string
  private readonly limits: typeof LOG_LIMITS
  private fd: number
  private size: number
  private held: string[] = []
  private heldBytes = 0
  private timer: NodeJS.Timeout | null = null
  private readonly onExit = () => this.close()

  constructor(path: string, limits: Partial<typeof LOG_LIMITS> = {}) {
    this.path = path
    this.limits = { ...LOG_LIMITS, ...limits }
    mkdirSync(dirname(path), { recursive: true })
    this.fd = openSync(path, "a")
    this.size = fstatSync(this.fd).size
    process.once("exit", this.onExit)
  }

  write(text: string) {
    if (this.fd < 0) return
    const bytes = Buffer.byteLength(text)
    if (this.size >= this.limits.maxBytes) {
      this.flush()
      this.rotate()
    }
    this.held.push(text)
    this.heldBytes += bytes
    this.size += bytes
    if (this.heldBytes >= this.limits.flushBytes) this.flush()
    else
      this.timer ??= setTimeout(() => this.flush(), this.limits.flushMs).unref()
  }

  /** Writes what is held to disk, now. */
  flush() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.held.length) return
    const text = this.held.join("")
    this.held = []
    this.heldBytes = 0
    writeSync(this.fd, text)
  }

  /** Flushes, and closes the file; a log closed is written to no more. */
  close() {
    process.off("exit", this.onExit)
    if (this.fd < 0) return
    this.flush()
    closeSync(this.fd)
    this.fd = -1
  }

  private rotate() {
    closeSync(this.fd)
    const { keep } = this.limits
    rmSync(`${this.path}.${keep - 1}`, { force: true })
    for (let n = keep - 2; n >= 1; n--)
      if (existsSync(`${this.path}.${n}`))
        renameSync(`${this.path}.${n}`, `${this.path}.${n + 1}`)
    if (keep > 1) renameSync(this.path, `${this.path}.1`)
    else rmSync(this.path, { force: true })
    this.fd = openSync(this.path, "a")
    this.size = 0
  }
}

/** The last [count] lines of a stream of text, for the failure page. */
export class LogTail {
  private readonly count: number
  private kept: string[] = []
  private partial = ""

  constructor(count: number) {
    this.count = count
  }

  push(chunk: string) {
    const lines = (this.partial + chunk).split("\n")
    this.partial = lines.pop() ?? ""
    this.kept = [...this.kept, ...lines].slice(-this.count)
  }

  lines(): string[] {
    return [...this.kept, ...(this.partial ? [this.partial] : [])].slice(
      -this.count
    )
  }
}
