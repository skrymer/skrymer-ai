import type { ChildProcess, SpawnOptions } from "node:child_process"
import { EventEmitter } from "node:events"
import { connect, createServer, type Socket } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type Busy,
  SHUTDOWN_GRACE_MS,
  backendEnv,
  // <postgres>
  databaseFailure,
  glibcFailure,
  glibcReader,
  UPGRADE_HEARD_MS,
  UPGRADING,
  UpgradeWatch,
  // </postgres>
  healthUrl,
  healthWaitFor,
  javaArgs,
  javaFailure,
  portHolder,
  portWait,
  closed,
  running,
  spawnBackend,
  stopBackend,
  sweepGroup,
  waitForHealth,
} from "./backend.ts"

// A test on the fake clock, or spying on process.kill, gets the real ones back however it ends, so
// none leaks into the next.
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("the backend's process", () => {
  it("runs the jar on the port and the loopback address, its data in the folder given", () => {
    // Given a jar, a port and a data folder
    // <postgres>
    // And the PostgreSQL binaries the backend runs its database from
    // </postgres>

    // When the Java arguments are worked out
    const args = javaArgs({
      jar: "/opt/app.jar",
      port: 47001,
      dataDir: "/data",
      // <postgres>
      postgres: "/opt/postgres",
      // </postgres>
    })

    // Then any JVM flag comes before the jar, and Spring's settings after it
    expect(args).toEqual([
      // <sqlite>
      "--enable-native-access=ALL-UNNAMED",
      // </sqlite>
      "-jar",
      "/opt/app.jar",
      "--server.port=47001",
      "--server.address=127.0.0.1",
      "--app.data-dir=/data",
      // <postgres>
      "--app.postgres.binaries=/opt/postgres",
      // </postgres>
    ])
  })

  it("runs on the AOT cache when there is one, its flag and any other JVM option before the jar", () => {
    // Given the app's jar, its cache, and a further JVM option

    // When the Java arguments are worked out
    const args = javaArgs({
      jar: "/opt/app.jar",
      port: 47001,
      dataDir: "/data",
      // <postgres>
      postgres: "/opt/postgres",
      // </postgres>
      aotCache: "/opt/app.aot",
      jvm: ["-XX:AOTMode=on"],
    })

    // Then the JVM reads them all before -jar, the cache first
    expect(args.slice(0, args.indexOf("-jar"))).toEqual([
      // <sqlite>
      "--enable-native-access=ALL-UNNAMED",
      // </sqlite>
      "-XX:AOTCache=/opt/app.aot",
      "-XX:AOTMode=on",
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
  /** A server listening on a loopback port of its own. */
  async function listening() {
    const server = createServer((socket) => socket.on("error", () => {}))
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as { port: number }
    return {
      server,
      port,
      close: () => new Promise((resolve) => server.close(resolve)),
    }
  }

  it("is held by a listener while a program listens on it, and by nothing once it stops", async () => {
    // Given a server listening on a loopback port
    const { port, close } = await listening()

    // When the port is checked while it listens, and after it closes
    const taken = await portHolder(port)
    await close()
    const free = await portHolder(port)

    // Then a listener holds it, then nothing
    expect([taken, free]).toEqual(["listener", null])
  })

  it("is held by a connection while an outgoing one has it, though nothing listens on it", async () => {
    // Given a connection to a server on this machine, on the port Linux gave it
    const { server, port: other, close } = await listening()
    const accepted = new Promise<Socket>((resolve) =>
      server.once("connection", resolve)
    )
    const client = connect(other, "127.0.0.1")
    const peer = await accepted
    const port = client.localPort!

    // When the port is checked while it is open, and after the server ends it
    const held = await portHolder(port)
    const ended = new Promise((resolve) => client.once("close", resolve))
    peer.end()
    await ended
    const free = await portHolder(port)
    await close()

    // Then the connection holds it, then nothing
    expect([held, free]).toEqual(["connection", null])
  })

  /** A port whose holders are [holders] in turn, the last for good, and how often it was asked. */
  const heldBy = (...holders: Awaited<ReturnType<typeof portHolder>>[]) =>
    vi.fn(async () => (holders.length > 1 ? holders.shift()! : holders[0]!))

  it("is waited for while a connection holds it, said once, until it is free", async () => {
    // Given a port a connection holds for two looks, on a fake clock
    vi.useFakeTimers()
    const holder = heldBy("connection", "connection", null)
    const onWait = vi.fn()

    // When it is waited for
    const wait = portWait(23001, { holder, onWait })
    await vi.advanceTimersByTimeAsync(1_000)

    // Then nothing holds it at the end, after three looks, and the wait was said once
    expect(await wait).toBeNull()
    expect(holder).toHaveBeenCalledTimes(3)
    expect(onWait).toHaveBeenCalledTimes(1)
  })

  it("is given up on after five seconds when the connection stays", async () => {
    // Given a port a connection holds for good, on a fake clock
    vi.useFakeTimers()
    const given = vi.fn()

    // When it is waited for, just short of five seconds and then past them
    void portWait(23001, { holder: heldBy("connection") }).then(given)
    await vi.advanceTimersByTimeAsync(4_900)
    const early = given.mock.calls.length
    await vi.advanceTimersByTimeAsync(500)

    // Then it was still waiting before, and says a connection holds it after
    expect(early).toBe(0)
    expect(given).toHaveBeenCalledWith("connection")
  })

  it("is not waited for when a program listens on it", async () => {
    // Given a port a program listens on
    const holder = heldBy("listener")
    const onWait = vi.fn()

    // When it is waited for
    const held = await portWait(23001, { holder, onWait })

    // Then the listener is named after one look, with no wait
    expect(held).toBe("listener")
    expect(holder).toHaveBeenCalledTimes(1)
    expect(onWait).not.toHaveBeenCalled()
  })

  it("is no longer waited for once the app quits", async () => {
    // Given a port a connection holds for good, waited for on a fake clock
    vi.useFakeTimers()
    const quit = new AbortController()
    const holder = heldBy("connection")
    const wait = portWait(23001, { holder, signal: quit.signal })
    const ended = expect(wait).rejects.toThrow(/abort/i)

    // When the app quits, and a moment passes
    quit.abort()
    await vi.advanceTimersByTimeAsync(300)

    // Then the wait has ended, with no further look
    await ended
    expect(holder).toHaveBeenCalledTimes(1)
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

  it("asks with the headers it is given, the UI token among them", async () => {
    // Given a backend answering UP, and the requests it gets recorded
    const asked: RequestInit[] = []
    const fetch = (async (_: string, init: RequestInit) => (
      asked.push(init),
      new Response(JSON.stringify({ status: "UP" }))
    )) as unknown as typeof globalThis.fetch

    // When the shell waits for it with its token
    await waitForHealth("http://x/", {
      everyMs: 1,
      fetch,
      headers: { Authorization: "Bearer t" },
    })

    // Then the request carried the token
    expect(asked[0]!.headers).toEqual({ Authorization: "Bearer t" })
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
  /** A backend that ignores SIGTERM, its own signals and those sent its group recorded instead of sent, till the test ends. */
  function stubbornBackend() {
    const sent: [number, string][] = []
    const child = Object.assign(new EventEmitter(), {
      pid: 4242,
      exitCode: null,
      signalCode: null,
      kill: vi.fn((signal: string) => sent.push([4242, signal])),
    }) as unknown as ChildProcess
    vi.spyOn(process, "kill").mockImplementation(
      ((pid: number, signal: string) => (
        sent.push([pid, signal]),
        true
      )) as typeof process.kill
    )
    return { child, sent }
  }

  it("asks Java alone to stop, waits out Spring's graceful shutdown, then kills the process group", async () => {
    // Given a backend that ignores SIGTERM
    vi.useFakeTimers()
    const { child, sent } = stubbornBackend()

    // When the shell stops it, and the grace runs out
    const stopped = stopBackend(child)
    vi.advanceTimersByTime(SHUTDOWN_GRACE_MS - 1)
    const beforeGrace = [...sent]
    vi.advanceTimersByTime(1)
    const atGrace = [...sent]
    child.emit("exit", null, "SIGKILL")
    await stopped

    // Then Java alone got SIGTERM at once, so what it started stops in Spring's order, and the group SIGKILL only once the grace, over Spring's 20s phase and a database's stop, ran out
    expect(SHUTDOWN_GRACE_MS).toBeGreaterThan(40_000)
    expect(beforeGrace).toEqual([[4242, "SIGTERM"]])
    expect(atGrace).toEqual([
      [4242, "SIGTERM"],
      [-4242, "SIGKILL"],
    ])
  })

  it("sends nothing more once Java has exited: the sweep of its group is the exit handler's alone", async () => {
    // Given a backend that stops when asked
    const { child, sent } = stubbornBackend()

    // When the shell stops it, and Java exits
    const stopped = stopBackend(child)
    child.emit("exit", 0, null)
    await stopped

    // Then Java alone got SIGTERM: what it left in its group is swept by the handler start() puts on its exit, once
    expect(sent).toEqual([[4242, "SIGTERM"]])
  })

  it("sweeps what Java left in its group with SIGTERM, and nothing once the group is gone", () => {
    // Given a backend that has exited, once with something left in its group, once with nothing
    const { child, sent } = stubbornBackend()

    // When its group is swept, then swept again once the group is gone
    sweepGroup(child)
    vi.mocked(process.kill).mockImplementation(() => {
      throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" })
    })
    let again: unknown = null
    try {
      sweepGroup(child)
    } catch (error) {
      again = error
    }

    // Then the group got SIGTERM, and the empty group's ESRCH is no failure
    expect(sent).toEqual([[-4242, "SIGTERM"]])
    expect(again).toBeNull()
  })
})

// <postgres>
describe("a backend whose database couldn't start", () => {
  it("is told apart by its exit code: a PostgreSQL that couldn't start, an upgrade that failed or had no room, data another app holds, or data it can't read", () => {
    // Given the exit codes the backend ends with when its database can't start, and others, and its data folder

    // When each is explained
    const [
      unavailable,
      upgradeFailed,
      noSpace,
      inUse,
      anotherMajor,
      other,
      signalled,
    ] = [69, 70, 75, 73, 78, 1, null].map((code) => databaseFailure(code, "/d"))

    // Then each names the database and what to do, and any other code says nothing of it
    expect(unavailable?.reason).toMatch(/PostgreSQL, couldn't start/)
    expect(unavailable?.hint).toMatch(/last log lines/)
    expect(upgradeFailed?.reason).toMatch(
      /upgrading the app's data to a new version of PostgreSQL failed/i
    )
    expect(upgradeFailed?.hint).toContain("/d/postgres/upgrade.log")
    expect(upgradeFailed?.hint).toMatch(/data is untouched/)
    expect(noSpace?.reason).toMatch(/not enough free disk space/i)
    expect(noSpace?.hint).toMatch(/data is untouched/)
    expect(inUse?.reason).toMatch(/another running copy of the app/i)
    expect(inUse?.hint).toMatch(/Close it.*data is untouched/)
    expect(anotherMajor?.reason).toMatch(
      /version of PostgreSQL this version of the app can't read/
    )
    expect(anotherMajor?.hint).toMatch(
      /Run the version of the app that made the data/
    )
    expect([other, signalled]).toEqual([null, null])
  })
})

describe("an upgrade of the backend's data", () => {
  const clock = () => {
    const at = { ms: 1_000_000 }
    return { at, now: () => at.ms }
  }

  it("is told by the backend's output, naming the major it upgrades to, however the line is split", () => {
    // Given a backend saying, among its other lines, that it upgrades to PostgreSQL 19, the line split across chunks
    const watch = new UpgradeWatch(clock().now)

    // When the shell reads its output
    watch.push("Starting Application\nskrymer-ai: upgrading-")
    const halfway = watch.upgradingTo()
    watch.push("postgres to=19\nmore output\n")

    // Then it is upgrading to 19 once the whole line is in, and not before
    expect(halfway).toBeNull()
    expect(watch.upgradingTo()).toBe(19)
  })

  it("is over once the backend says it is done", () => {
    // Given a backend that said it upgrades to PostgreSQL 19
    const watch = new UpgradeWatch(clock().now)
    watch.push(`${UPGRADING} to=19\n`)

    // When it says it is done
    watch.push(`${UPGRADING} done\n`)

    // Then it is no longer upgrading
    expect(watch.upgradingTo()).toBeNull()
  })

  it("is taken for one only while its heartbeats keep coming, so a backend gone quiet is waited on no longer", () => {
    // Given a backend that said it upgrades to PostgreSQL 19
    const { at, now } = clock()
    const watch = new UpgradeWatch(now)
    watch.push(`${UPGRADING} to=19\n`)

    // When the heartbeat's allowance passes in silence, and then it beats again
    at.ms += UPGRADE_HEARD_MS
    const within = watch.upgradingTo()
    at.ms += 1
    const quiet = watch.upgradingTo()
    watch.push(`${UPGRADING} to=19\n`)

    // Then it was upgrading up to the allowance, not past it, and is again once heard from
    expect([within, quiet, watch.upgradingTo()]).toEqual([19, null, 19])
  })

  it("tells when it was last heard of, its end among it, so a wait counts from then", () => {
    // Given a backend not yet heard upgrading
    const { at, now } = clock()
    const watch = new UpgradeWatch(now)
    const before = watch.lastHeard()

    // When it says it upgrades, and later that it is done
    watch.push(`${UPGRADING} to=19\n`)
    const started = watch.lastHeard()
    at.ms += 5_000
    watch.push(`${UPGRADING} done\n`)

    // Then it was heard of at neither time before, then at each line's
    expect([before, started, watch.lastHeard()]).toEqual([
      null,
      1_000_000,
      1_005_000,
    ])
  })

  it("isn't told by output that only looks like it", () => {
    // Given lines that mention the upgrade but aren't the backend's own line
    const watch = new UpgradeWatch(clock().now)

    // When the shell reads them
    watch.push(`echo ${UPGRADING} to=19\n${UPGRADING} to=nineteen\n`)

    // Then it isn't upgrading
    expect(watch.upgradingTo()).toBeNull()
  })
})

describe("the machine's C library", () => {
  it("is glibc 2.36 or newer, which the bundled PostgreSQL was built against, or the app says so before it starts", () => {
    // Given glibc versions around the floor, and a machine without glibc

    // When each is checked
    const [older, floor, newer, major, none] = [
      "2.35",
      "2.36",
      "2.39",
      "3.0",
      undefined,
    ].map(glibcFailure)

    // Then an older glibc and none at all are refused, naming the floor, and the floor and newer pass
    expect(older?.reason).toMatch(/glibc 2\.35.*needs glibc 2\.36 or newer/)
    expect(none?.reason).toMatch(/not glibc/)
    expect([floor, newer, major]).toEqual([null, null, null])
  })

  it("is read once, from Node's report with its network part left out, which would look up every socket's endpoints by reverse DNS", () => {
    // Given a report that records whether it was asked for its network part
    const asked: boolean[] = []
    const report = {
      excludeNetwork: false,
      getReport() {
        asked.push(this.excludeNetwork)
        return { header: { glibcVersionRuntime: "2.39" } }
      },
    }

    // When the glibc version is read twice
    const read = glibcReader(report)
    const versions = [read(), read()]

    // Then both reads give it, from one report made without its network part
    expect(versions).toEqual(["2.39", "2.39"])
    expect(asked).toEqual([true])
  })
})
// </postgres>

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
      javaArgs({
        jar: "/a.jar",
        port: 1,
        dataDir: "/data",
        // <postgres>
        postgres: "/postgres",
        // </postgres>
      }),
      { ui: "ui", shell: "shell" },
      fake
    )

    // Then it is detached, with no data folder in its environment
    expect(spawned[0]!.options.detached).toBe(true)
    expect(Object.keys(spawned[0]!.options.env ?? {})).not.toContain(
      "APP_DATADIR"
    )
  })

  it("passes it the launch's tokens in its environment, never on its command line, where ps shows them", () => {
    // Given a stand-in for spawn, and the shell's own environment
    const spawned: { args: string[]; options: SpawnOptions }[] = []
    const fake = ((_: string, args: string[], options: SpawnOptions) => (
      spawned.push({ args, options }),
      {}
    )) as unknown as typeof import("node:child_process").spawn
    process.env.DESKTOP_TEST_INHERITED = "kept"

    // When the backend is spawned with its tokens
    spawnBackend(
      "java",
      javaArgs({
        jar: "/a.jar",
        port: 1,
        dataDir: "/data",
        // <postgres>
        postgres: "/postgres",
        // </postgres>
      }),
      { ui: "s3cret-ui", shell: "s3cret-shell" },
      fake
    )
    delete process.env.DESKTOP_TEST_INHERITED

    // Then each token is in the variable Spring binds to its property, beside the shell's own environment, and in no argument
    const { args, options } = spawned[0]!
    expect(options.env?.APP_LOCALAPI_UITOKEN).toBe("s3cret-ui")
    expect(options.env?.APP_LOCALAPI_SHELLTOKEN).toBe("s3cret-shell")
    expect(options.env?.DESKTOP_TEST_INHERITED).toBe("kept")
    expect(args.join(" ")).not.toMatch(/s3cret/)
  })

  it("passes on none of Spring's settings from the shell's environment, so an inherited dev profile can't run", () => {
    // Given an environment with the dev profile active and Spring settings in JSON, as a terminal that ran just up might have
    const env = backendEnv(
      {
        PATH: "/usr/bin",
        SPRING_PROFILES_ACTIVE: "dev",
        SPRING_APPLICATION_JSON: '{"app":{"local-api":{"ui-token":"x"}}}',
        SPRING_CONFIG_ADDITIONAL_LOCATION: "/tmp/evil/",
        APP_LOCALAPI_UITOKEN: "inherited",
      },
      { ui: "random-ui", shell: "random-shell" }
    )

    // When the backend's environment is read

    // Then no SPRING_ variable is left, the tokens are the launch's, and the rest is kept
    expect(
      Object.keys(env).filter((name) => name.startsWith("SPRING_"))
    ).toEqual([])
    expect(env.APP_LOCALAPI_UITOKEN).toBe("random-ui")
    expect(env.APP_LOCALAPI_SHELLTOKEN).toBe("random-shell")
    expect(env.PATH).toBe("/usr/bin")
  })

  it("pipes its output, so the shell can log it", () => {
    // Given a stand-in for spawn
    const spawned: SpawnOptions[] = []
    const fake = ((_: string, __: string[], options: SpawnOptions) => (
      spawned.push(options),
      {}
    )) as unknown as typeof import("node:child_process").spawn

    // When the backend is spawned
    spawnBackend("java", [], { ui: "ui", shell: "shell" }, fake)

    // Then its stdin is closed and its stdout and stderr piped to the shell
    expect(spawned[0]!.stdio).toEqual(["ignore", "pipe", "pipe"])
  })

  it("that Java can't start fails naming the Java tried, and how to give it one", () => {
    // Given Java missing from the PATH

    // When the failure is worked out
    const failure = javaFailure(
      "java",
      Object.assign(new Error("spawn java ENOENT"), { code: "ENOENT" })
    )

    // Then it names java and says to install a JDK or set JAVA_HOME
    expect(failure.reason).toBe(
      "Java could not be started (java): spawn java ENOENT."
    )
    expect(failure.hint).toMatch(/JAVA_HOME/)
  })

  it("that the bundled runtime can't start fails naming where it should be, and says to reinstall", () => {
    // Given a packaged app whose runtime is gone
    const java = "/opt/shop/resources/runtime/bin/java"

    // When the failure is worked out for the bundled runtime
    const failure = javaFailure(
      java,
      Object.assign(new Error(`spawn ${java} ENOENT`), { code: "ENOENT" }),
      true
    )

    // Then it names the runtime's path and says to reinstall, never to install a JDK
    expect(failure.reason).toBe(
      `The bundled runtime is missing at ${java} (spawn ${java} ENOENT).`
    )
    expect(failure.hint).toMatch(/^Reinstall the app/)
    expect(failure.hint).not.toMatch(/JAVA_HOME/)
  })
})

describe("the bundled runtime, when it won't start", () => {
  const java = "/opt/shop/resources/runtime/bin/java"
  const failing = (code: string) =>
    javaFailure(
      java,
      Object.assign(new Error(`spawn ${java} ${code}`), { code }),
      true
    )

  it("is named present but not runnable when it can't be executed, to reinstall or make executable", () => {
    // Given a runtime whose java has lost its executable bit, and one that isn't a program for this machine

    // When the failure is worked out for each
    const [denied, foreign] = [failing("EACCES"), failing("ENOEXEC")]

    // Then each names the file as there but not runnable, and says to reinstall or check its permissions
    for (const failure of [denied, foreign]) {
      expect(failure.reason).toMatch(
        new RegExp(`^The bundled runtime at ${java} can't be run`)
      )
      expect(failure.hint).toMatch(
        /Reinstall the app, or check that .* is executable/
      )
    }
    expect(denied.reason).toContain("EACCES")
    expect(foreign.reason).toContain("ENOEXEC")
  })

  it("is named by the error's code otherwise, to reinstall", () => {
    // Given a runtime that failed to spawn for another reason

    // When the failure is worked out
    const failure = failing("E2BIG")

    // Then it says the runtime couldn't start, with the code, and to reinstall
    expect(failure.reason).toBe(
      `The bundled runtime at ${java} could not be started (E2BIG: spawn ${java} E2BIG).`
    )
    expect(failure.hint).toMatch(/^Reinstall the app/)
  })
})

describe("a backend once healthy", () => {
  const child = () =>
    Object.assign(new EventEmitter(), {
      exitCode: null as number | null,
      signalCode: null as string | null,
    }) as unknown as ChildProcess

  it("says why when it exits, by its exit code or its signal", async () => {
    // Given two healthy backends
    const [crashed, killed] = [child(), child()]
    const said: string[] = []
    for (const each of [crashed, killed])
      running(each, async () => {}, closed(each)).onExit((why) =>
        said.push(why)
      )

    // When one exits with code 1 and the other is killed
    crashed.emit("close", 1, null)
    killed.emit("close", null, "SIGKILL")
    await Promise.resolve()

    // Then each says how it stopped
    expect(said).toEqual([
      "The backend stopped unexpectedly (exit code 1).",
      "The backend stopped unexpectedly (SIGKILL).",
    ])
  })

  it("tells of its exit only once its output has drained, so the failure page has its last lines", async () => {
    // Given a healthy backend whose last output comes through its pipe after it exited
    const backend = child()
    const heard: string[] = []
    running(backend, async () => {}, closed(backend)).onExit(() =>
      heard.push("exit told")
    )

    // When it exits, its last line arrives, and its pipes close
    backend.emit("exit", 1, null)
    await Promise.resolve()
    heard.push("last line")
    backend.emit("close", 1, null)
    await Promise.resolve()

    // Then the exit was told after the last line
    expect(heard).toEqual(["last line", "exit told"])
  })

  it("that ended before it is listened to says so as soon as it is", async () => {
    // Given a backend watched from its spawn, which ended between its health check and the listener
    const gone = child()
    const ended = closed(gone)
    gone.emit("close", 3, null)
    const said: string[] = []

    // When its exit is listened for
    running(gone, async () => {}, ended).onExit((why) => said.push(why))
    await Promise.resolve()

    // Then the listener hears
    expect(said).toEqual(["The backend stopped unexpectedly (exit code 3)."])
  })
})

describe("how long the shell waits for health", () => {
  // The deadlines below are milliseconds long, so they run on Vitest's fake clock: each poll's sleep
  // passes when the clock is advanced, never in real time a loaded machine may stretch
  // (https://vitest.dev/guide/mocking/timers).

  /** The backend busy with [what], or not when null, and never heard busy at any other time. */
  const doing = (what: string | null): Busy => ({ doing: what, lastAt: null })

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

  it("waits past its deadline while the backend says it is busy, as an upgrade of its data is, saying so once and when it is done", async () => {
    // Given a backend refusing for longer than the deadline while busy upgrading, then UP
    let polls = 0
    const fetch = (async () => {
      polls += 1
      if (polls < 40) throw new Error("ECONNREFUSED")
      return new Response(JSON.stringify({ status: "UP" }))
    }) as unknown as typeof globalThis.fetch
    const told: (string | null)[] = []

    // When the shell waits on it with a short deadline, on the fake clock
    vi.useFakeTimers()
    const start = Date.now()
    const waited = waitForHealth("http://x/", {
      everyMs: 1,
      timeoutMs: 10,
      busy: () => doing(polls < 35 ? "upgrading" : null),
      onBusy: (what) => told.push(what),
      fetch,
    })
    const timersRun = vi.runAllTimersAsync()

    // Then the wait outlasted the deadline, and was told of the business once, and of its end
    await Promise.all([expect(waited).resolves.toBeUndefined(), timersRun])
    expect(Date.now() - start).toBeGreaterThan(10)
    expect(told).toEqual(["upgrading", null])
  })

  /** The timeout the hanging requests below are dropped at, the wait's requestMs. */
  const REQUEST_MS = 50

  /**
   * A request that hangs till [REQUEST_MS] on the fake clock, has [meanwhile] happen, then is dropped
   * as the real one is at its timeout: AbortSignal.timeout runs on the real clock, which the fake one
   * doesn't drive, so the request keeps the time itself.
   */
  const hanging = (meanwhile: () => void) =>
    (async (_url: string, init: RequestInit) => {
      expect(init.signal).toBeInstanceOf(AbortSignal)
      await new Promise((resolve) => setTimeout(resolve, REQUEST_MS))
      meanwhile()
      throw new DOMException("The operation timed out.", "TimeoutError")
    }) as unknown as typeof globalThis.fetch

  /** [first] for the first request, and UP for every one after it. */
  const thenUp = (first: typeof globalThis.fetch) => {
    let polls = 0
    return (async (...args: Parameters<typeof globalThis.fetch>) =>
      (polls += 1) === 1
        ? first(...args)
        : new Response(
            JSON.stringify({ status: "UP" })
          )) as typeof globalThis.fetch
  }

  it("waits on a backend that turned busy during a request dropped past the deadline, and, ending healthy, tells nothing more", async () => {
    // Given a backend that says it is upgrading while a request to it hangs past the deadline until dropped, then answers UP
    vi.useFakeTimers()
    let upgrading = false
    const fetch = thenUp(hanging(() => (upgrading = true)))
    const told: (string | null)[] = []

    // When the shell waits on it with a shorter deadline
    const waited = waitForHealth("http://x/", {
      everyMs: 1,
      requestMs: REQUEST_MS,
      timeoutMs: 10,
      busy: () => doing(upgrading ? "upgrading" : null),
      onBusy: (what) => told.push(what),
      fetch,
    })
    const timersRun = vi.runAllTimersAsync()

    // Then the business heard after the request held the deadline off, and was told, and the healthy end told nothing more
    await Promise.all([expect(waited).resolves.toBeUndefined(), timersRun])
    expect(told).toEqual(["upgrading"])
  })

  it("waits on a backend busy only within one request, by when it was last heard busy", async () => {
    // Given a backend that starts and ends an upgrade while a request to it hangs past the deadline, then answers UP
    vi.useFakeTimers()
    let heard: number | null = null
    const fetch = thenUp(hanging(() => (heard = Date.now())))

    // When the shell waits on it with a shorter deadline, never seeing it busy when it looks
    const waited = waitForHealth("http://x/", {
      everyMs: 1,
      requestMs: REQUEST_MS,
      timeoutMs: 10,
      busy: () => ({ doing: null, lastAt: heard }),
      fetch,
    })
    const timersRun = vi.runAllTimersAsync()

    // Then the deadline counted from when it was last heard busy
    await Promise.all([expect(waited).resolves.toBeUndefined(), timersRun])
  })

  it("gives up on a backend last heard busy longer ago than the deadline, counting from then", async () => {
    // Given a backend refusing once, then heard busy as the next request starts, then quiet while it hangs past the deadline, never answering
    vi.useFakeTimers()
    let polls = 0
    let heard: number | null = null
    const fetch = (async (url: string, init: RequestInit) => {
      polls += 1
      if (polls === 1) throw new Error("ECONNREFUSED")
      heard ??= Date.now()
      return hanging(() => {})(url, init)
    }) as unknown as typeof globalThis.fetch

    // When the shell waits on it with a shorter deadline
    const waited = waitForHealth("http://x/", {
      everyMs: 1,
      requestMs: REQUEST_MS,
      timeoutMs: 10,
      busy: () => ({ doing: null, lastAt: heard }),
      fetch,
    })
    const timersRun = vi.runAllTimersAsync()

    // Then it gave up after the first request, the deadline counted from when it was heard, not held off for good
    await Promise.all([
      expect(waited).rejects.toThrow(/within 0.01s of its last being busy/),
      timersRun,
    ])
    expect(Date.now() - heard!).toBe(REQUEST_MS)
  })

  it("still asks once more after its last sleep, so a backend up just as the deadline passes is taken healthy", async () => {
    // Given a backend refusing until just after the deadline, then UP: a guard that judging the deadline after each request never moves before it, which the original wait already did right
    vi.useFakeTimers()
    const start = Date.now()
    const fetch = (async () => {
      if (Date.now() - start <= 10) throw new Error("ECONNREFUSED")
      return new Response(JSON.stringify({ status: "UP" }))
    }) as unknown as typeof globalThis.fetch

    // When the shell waits on it, its last poll within the deadline sleeping past it
    const waited = waitForHealth("http://x/", {
      everyMs: 4,
      timeoutMs: 10,
      fetch,
    })
    const timersRun = vi.runAllTimersAsync()

    // Then the request after that sleep found it UP
    await Promise.all([expect(waited).resolves.toBeUndefined(), timersRun])
  })

  it("says the backend exited, not that it was slow, when it exits during a request that ran past the deadline", async () => {
    // Given a backend that exits while a request to it hangs past the deadline
    vi.useFakeTimers()
    let exited: string | null = null
    const fetch = hanging(() => (exited = "the backend exited (1)"))

    // When the shell waits on it with a shorter deadline
    const waited = waitForHealth("http://x/", {
      everyMs: 1,
      requestMs: REQUEST_MS,
      timeoutMs: 10,
      failed: () => exited,
      fetch,
    })
    const timersRun = vi.runAllTimersAsync()

    // Then the wait gave the exit as its reason
    await Promise.all([
      expect(waited).rejects.toThrow("the backend exited (1)"),
      timersRun,
    ])
  })

  it("keeps its deadline from when the backend stopped being busy, however long it was", async () => {
    // Given a backend busy for a while, then never answering
    let polls = 0
    const fetch = (async () => {
      polls += 1
      throw new Error("ECONNREFUSED")
    }) as unknown as typeof globalThis.fetch

    // When the shell waits on it with a short deadline, on the fake clock
    vi.useFakeTimers()
    const waited = waitForHealth("http://x/", {
      everyMs: 1,
      timeoutMs: 20,
      busy: () => doing(polls < 30 ? "upgrading" : null),
      fetch,
    })
    const timersRun = vi.runAllTimersAsync()

    // Then it gave up once the deadline passed after the business ended, not before it ended, saying so
    await Promise.all([
      expect(waited).rejects.toThrow(/within 0.02s of its last being busy/),
      timersRun,
    ])
    expect(polls).toBeGreaterThan(30)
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
