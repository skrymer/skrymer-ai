import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LogTail, RotatingLog } from "./log.ts"

const dirs: string[] = []
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-log-"))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

describe("a rotating log", () => {
  it("creates its folder, and appends to the file across instances", () => {
    // Given a log in a folder that doesn't exist yet
    const path = join(scratch(), "logs", "backend.log")

    // When one instance writes and closes, and then another
    for (const line of ["first\n", "second\n"]) {
      const log = new RotatingLog(path)
      log.write(line)
      log.close()
    }

    // Then the file holds both, in order
    expect(readFileSync(path, "utf8")).toBe("first\nsecond\n")
  })

  it("moves a file aside on the first write after it reached its size, keeping only as many files as it is told", () => {
    // Given a log of 10 bytes a file, keeping three files
    const path = join(scratch(), "backend.log")
    const log = new RotatingLog(path, { maxBytes: 10, keep: 3 })

    // When five writes of 6 bytes each go in
    for (const line of ["aaaaa\n", "bbbbb\n", "ccccc\n", "ddddd\n", "eeeee\n"])
      log.write(line)
    log.close()

    // Then each file took writes until it reached 10 bytes, the newest is in the file, and the oldest beyond three is gone
    expect(readFileSync(path, "utf8")).toBe("eeeee\n")
    expect(readFileSync(`${path}.1`, "utf8")).toBe("ccccc\nddddd\n")
    expect(readFileSync(`${path}.2`, "utf8")).toBe("aaaaa\nbbbbb\n")
    expect(existsSync(`${path}.3`)).toBe(false)
  })

  it("counts what an earlier run left in the file toward its size", () => {
    // Given a file an earlier run left 12 bytes in, and a limit of 10
    const path = join(scratch(), "backend.log")
    const earlier = new RotatingLog(path)
    earlier.write("earlier run\n")
    earlier.close()

    // When a new run writes
    const later = new RotatingLog(path, { maxBytes: 10, keep: 2 })
    later.write("later\n")
    later.close()

    // Then the earlier run's lines went aside first
    expect(readFileSync(path, "utf8")).toBe("later\n")
    expect(readFileSync(`${path}.1`, "utf8")).toBe("earlier run\n")
  })

  it("holds writes in memory rather than touching the disk each time, and flushes them soon after", async () => {
    // Given a log that flushes 20ms after a write
    const path = join(scratch(), "backend.log")
    const log = new RotatingLog(path, { flushMs: 20 })

    // When a chunk is written
    log.write("chunk\n")

    // Then it isn't on disk at once, and is shortly after
    expect(readFileSync(path, "utf8")).toBe("")
    await vi.waitFor(() => expect(readFileSync(path, "utf8")).toBe("chunk\n"))
    log.close()
  })

  it("flushes what it holds when the process dies of an uncaught error", () => {
    // Given a process that writes to a log which wouldn't flush for a minute
    const path = join(scratch(), "backend.log")
    const script = `import { RotatingLog } from ${JSON.stringify(join(import.meta.dirname, "log.ts"))}
const log = new RotatingLog(${JSON.stringify(path)}, { flushMs: 60_000 })
log.write("last words\\n")
throw new Error("crash")`

    // When it crashes
    const crashed = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { encoding: "utf8" }
    )

    // Then its last words are on disk
    expect(crashed.status).not.toBe(0)
    expect(readFileSync(path, "utf8")).toBe("last words\n")
  })
})

describe("a log's tail", () => {
  it("keeps the last lines written, joining lines split across chunks", () => {
    // Given a tail of three lines
    const tail = new LogTail(3)

    // When chunks come in, one line split across two of them and the last unfinished
    for (const chunk of ["one\ntw", "o\nthree\n", "four\nfi"]) tail.push(chunk)

    // Then it holds the last three lines, the unfinished one among them
    expect(tail.lines()).toEqual(["three", "four", "fi"])
  })
})
