import type { ChildProcess, SpawnOptions } from "node:child_process"
import { EventEmitter } from "node:events"
import { createServer, type Socket } from "node:net"
import { describe, expect, it, vi } from "vitest"
import {
  SHUTDOWN_GRACE_MS,
  abortStartup,
  healthUrl,
  healthWaitFor,
  javaArgs,
  portTaken,
  spawnBackend,
  stopBackend,
  waitForHealth,
} from "./backend.ts"

describe("the backend's process", () => {
  it("runs the jar on the port and the loopback address, its data in the folder given, with native access", () => {
    // Given a jar, a port and a data folder

    // When the Java arguments are worked out
    const args = javaArgs({
      jar: "/opt/app.jar",
      port: 47001,
      dataDir: "/data",
    })

    // Then the JVM flag comes before the jar, and Spring's settings after it
    expect(args).toEqual([
      "--enable-native-access=ALL-UNNAMED",
      "-jar",
      "/opt/app.jar",
      "--server.port=47001",
      "--server.address=127.0.0.1",
      "--app.data-dir=/data",
    ])
  })

  it("is checked for health under /api on the loopback address", () => {
    // Given a port

    // When the health URL is worked out
    const url = healthUrl(47001)

    // Then it is the actuator's, under /api
    expect(url).toBe("http://127.0.0.1:47001/api/actuator/health")
  })
})

describe("the backend's port", () => {
  it("is taken while something listens on it, and free once it stops", async () => {
    // Given a server listening on a loopback port
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as { port: number }

    // When the port is checked while it listens, and after it closes
    const taken = await portTaken(port)
    await new Promise((resolve) => server.close(resolve))
    const free = await portTaken(port)

    // Then it is taken, then free
    expect([taken, free]).toEqual([true, false])
  })
})

describe("waiting for the backend", () => {
  const answering = (...answers: (object | Error)[]) => {
    const fetch = async () => {
      const answer = answers.shift() ?? answers.at(-1)
      if (answer instanceof Error) throw answer
      return new Response(JSON.stringify(answer), { status: 200 })
    }
    return fetch as unknown as typeof globalThis.fetch
  }

  it("ends once the backend answers UP, through refusals and DOWN", async () => {
    // Given a backend refusing, then DOWN, then UP
    const fetch = answering(
      new Error("ECONNREFUSED"),
      { status: "DOWN" },
      { status: "UP" }
    )

    // When the shell waits for it
    const waited = waitForHealth("http://127.0.0.1:1/api/actuator/health", {
      everyMs: 1,
      fetch,
    })

    // Then the wait ends
    await expect(waited).resolves.toBeUndefined()
  })

  it("stops with the reason as soon as the backend can't become healthy, and after the timeout", async () => {
    // Given a backend that never answers, once having exited
    const fetch = answering(new Error("ECONNREFUSED"))

    // When the shell waits for it, told it exited, and then without
    const exited = waitForHealth("http://x/", {
      everyMs: 1,
      fetch,
      failed: () => "the backend exited (1)",
    })
    const timedOut = waitForHealth("http://x/", {
      everyMs: 1,
      timeoutMs: 5,
      fetch,
    })

    // Then each wait fails, saying why
    await expect(exited).rejects.toThrow("the backend exited (1)")
    await expect(timedOut).rejects.toThrow(
      /no healthy answer at http:\/\/x\/ within 0.005s/
    )
  })
})

describe("stopping the backend", () => {
  it("waits out Spring's graceful shutdown before it kills the process group", async () => {
    // Given a backend that ignores SIGTERM, and signals recorded instead of sent
    vi.useFakeTimers()
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      exitCode: null,
      signalCode: null,
      kill: vi.fn(),
    }) as unknown as ChildProcess
    const sent: [number, string][] = []
    const kill = vi
      .spyOn(process, "kill")
      .mockImplementation(
        ((pid: number, signal: string) => (
          sent.push([pid, signal]),
          true
        )) as typeof process.kill
      )

    // When the shell stops it, and the grace runs out
    const stopped = stopBackend(child)
    vi.advanceTimersByTime(SHUTDOWN_GRACE_MS - 1)
    const beforeGrace = [...sent]
    vi.advanceTimersByTime(1)
    child.emit("exit", null, "SIGKILL")
    await stopped
    kill.mockRestore()
    vi.useRealTimers()

    // Then the group got SIGTERM at once and SIGKILL only once the grace, over Spring's 20s phase, ran out
    expect(SHUTDOWN_GRACE_MS).toBeGreaterThan(20_000)
    expect(beforeGrace).toEqual([[-4242, "SIGTERM"]])
    expect(sent).toEqual([
      [-4242, "SIGTERM"],
      [-4242, "SIGKILL"],
    ])
  })
})

describe("starting the backend", () => {
  it("runs it as the leader of its own process group, its data folder passed once, as an argument", () => {
    // Given a stand-in for spawn
    const spawned: { options: SpawnOptions }[] = []
    const fake = ((_: string, __: string[], options: SpawnOptions) => (
      spawned.push({ options }),
      {}
    )) as unknown as typeof import("node:child_process").spawn

    // When the backend is spawned
    spawnBackend(
      "java",
      javaArgs({ jar: "/a.jar", port: 1, dataDir: "/data" }),
      fake
    )

    // Then it is detached, with no data folder in its environment
    expect(spawned[0]!.options.detached).toBe(true)
    expect(Object.keys(spawned[0]!.options.env ?? {})).not.toContain(
      "APP_DATADIR"
    )
  })

  it("failing after the backend spawned stops it before the app exits, so no JVM is orphaned", async () => {
    // Given a spawned backend whose stop takes a while, and a record of what happened
    const order: string[] = []
    const stop = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      order.push("stopped")
    }

    // When startup fails
    await abortStartup(
      new Error("the backend exited (1) before it was healthy"),
      {
        backend: {} as ChildProcess,
        stop,
        exit: (code) => order.push(`exit ${code}`),
        log: (line) => order.push(line),
      }
    )

    // Then the reason is said, the backend stopped, and only then the app exits
    expect(order).toEqual([
      "the backend exited (1) before it was healthy",
      "stopped",
      "exit 1",
    ])
  })

  it("failing before any backend spawned exits at once", async () => {
    // Given no backend
    const order: string[] = []

    // When startup fails
    await abortStartup("no jar", {
      backend: null,
      stop: async () => void order.push("stopped"),
      exit: (code) => order.push(`exit ${code}`),
      log: (line) => order.push(line),
    })

    // Then nothing is stopped
    expect(order).toEqual(["no jar", "exit 1"])
  })
})

describe("how long the shell waits for health", () => {
  it("is bounded when it spawns the backend, and unbounded when it attaches to one Gradle may still be building", () => {
    // Given each mode

    // When the wait is worked out
    const [spawn, attach] = [healthWaitFor("spawn"), healthWaitFor("attach")]

    // Then spawning gives up after two minutes, and attaching never does
    expect(spawn.timeoutMs).toBe(120_000)
    expect(attach.timeoutMs).toBe(Number.POSITIVE_INFINITY)
  })

  it("says it is still waiting, now and then, however long it takes", async () => {
    // Given a backend refusing three times, then UP, and progress asked for on every poll
    const refusals = [
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
      new Error("ECONNREFUSED"),
    ]
    const fetch = (async () => {
      const refusal = refusals.shift()
      if (refusal) throw refusal
      return new Response(JSON.stringify({ status: "UP" }))
    }) as unknown as typeof globalThis.fetch
    const said: number[] = []

    // When the shell waits with no deadline
    await waitForHealth("http://x/", {
      everyMs: 1,
      timeoutMs: Number.POSITIVE_INFINITY,
      progressMs: 0,
      progress: (elapsed) => said.push(elapsed),
      fetch,
    })

    // Then it said so while refused, and still ended once UP
    expect(said.length).toBeGreaterThanOrEqual(3)
  })

  it("gives up on a request the backend accepts but never answers, and polls again", async () => {
    // Given a server that accepts connections and never answers
    const sockets: Socket[] = []
    const server = createServer((socket) => void sockets.push(socket))
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as { port: number }

    // When the shell waits on it with a short request timeout and deadline
    const waited = waitForHealth(
      `http://127.0.0.1:${port}/api/actuator/health`,
      { everyMs: 1, requestMs: 50, timeoutMs: 300 }
    )

    // Then the wait ends at its deadline rather than hanging on the first request
    await expect(waited).rejects.toThrow(/no healthy answer/)
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => server.close(resolve))
  })
})
