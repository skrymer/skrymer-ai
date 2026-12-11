import { describe, expect, it } from "vitest"
import { StartupFailure, type Failure } from "./failure.ts"
import { lifecycle, shownWindow, type Running } from "./lifecycle.ts"

/** Screens that record what was shown, in order. */
function screens() {
  const shown: string[] = []
  return {
    shown,
    splash: () => void shown.push("splash"),
    main: async () => void shown.push("main"),
    failure: (failure: Failure) =>
      void shown.push(`failure: ${failure.reason}`),
  }
}

/** A running backend the test can crash, recording when it is stopped. */
function backend(stops: string[] = []) {
  let exit: ((why: string) => void) | undefined
  const running: Running = {
    stop: async () => void stops.push("stopped"),
    onExit: (listener) => (exit = listener),
  }
  return { running, crash: (why: string) => exit?.(why) }
}

describe("the app's life", () => {
  it("shows the splash, then the main window once the backend is healthy", async () => {
    // Given a backend that starts
    const shown = screens()
    const life = lifecycle({
      screens: shown,
      start: async () => backend().running,
    })

    // When the app launches
    await life.launch()

    // Then the splash came first, then the main window
    expect(shown.shown).toEqual(["splash", "main"])
  })

  it("shows the failure window when the backend never becomes healthy, and opens no main window", async () => {
    // Given a backend whose start times out
    const shown = screens()
    const life = lifecycle({
      screens: shown,
      start: async () => {
        throw new Error("the backend gave no healthy answer within 120s")
      },
    })

    // When the app launches
    await life.launch()

    // Then the splash gives way to the failure, saying why
    expect(shown.shown).toEqual([
      "splash",
      "failure: The backend gave no healthy answer within 120s.",
    ])
  })

  it("shows the failure window when the backend crashes after startup, and doesn't restart it", async () => {
    // Given a backend that started
    const shown = screens()
    const started = backend()
    let starts = 0
    const life = lifecycle({
      screens: shown,
      start: async () => (starts++, started.running),
    })
    await life.launch()

    // When it crashes
    started.crash("The backend stopped unexpectedly (SIGKILL).")

    // Then the failure shows, and the backend was started only once
    expect(shown.shown).toEqual([
      "splash",
      "main",
      "failure: The backend stopped unexpectedly (SIGKILL).",
    ])
    expect(starts).toBe(1)
  })

  it("goes back to the splash on Restart, and then to the main window", async () => {
    // Given a backend that failed its first start and starts the second time
    const shown = screens()
    const starts = [
      async (): Promise<Running> => {
        throw new StartupFailure({ reason: "Port 1 is taken." })
      },
      async () => backend().running,
    ]
    const life = lifecycle({ screens: shown, start: () => starts.shift()!() })
    await life.launch()

    // When Restart is clicked, twice at once
    await Promise.all([life.restart(), life.restart()])

    // Then it restarted once: splash, main
    expect(shown.shown).toEqual([
      "splash",
      "failure: Port 1 is taken.",
      "splash",
      "main",
    ])
  })

  it("stops a running backend before it restarts it", async () => {
    // Given a backend that started
    const stops: string[] = []
    const shown = screens()
    const life = lifecycle({
      screens: shown,
      start: async () => backend(stops).running,
    })
    await life.launch()

    // When the app restarts
    await life.restart()

    // Then the first backend was stopped
    expect(stops).toEqual(["stopped"])
  })

  it("takes no exit for a crash once the backend is released to be stopped on quit", async () => {
    // Given a backend that started
    const shown = screens()
    const started = backend()
    const life = lifecycle({
      screens: shown,
      start: async () => started.running,
    })
    await life.launch()

    // When the app quits, releasing it, and it then exits
    const released = life.release()
    started.crash("The backend stopped unexpectedly (SIGTERM).")

    // Then it was handed over, and no failure shows
    expect(released).toBe(started.running)
    expect(life.release()).toBeNull()
    expect(shown.shown).toEqual(["splash", "main"])
  })

  it("shows the failure window when the main window can't load, and launches without a rejection", async () => {
    // Given a backend that starts, and a main window whose dev server is down
    const shown = {
      ...screens(),
      main: async () => {
        throw new Error(
          "ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:5173/'"
        )
      },
    }
    const life = lifecycle({
      screens: shown,
      start: async () => backend().running,
    })

    // When the app launches, and later restarts
    await life.launch()
    await life.restart()

    // Then each launch ends on the failure, and neither rejects
    expect(shown.shown).toEqual([
      "splash",
      "failure: ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:5173/'.",
      "splash",
      "failure: ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:5173/'.",
    ])
  })

  it("shows the crash once when the backend dies while the main window loads, however the load ends", async () => {
    // Given a backend that starts, and a main window that fails its load once the backend crashed
    const started = backend()
    const shown = screens()
    const life = lifecycle({
      screens: {
        ...shown,
        main: async () => {
          started.crash("The backend stopped unexpectedly (exit code 1).")
          throw new Error("ERR_FAILED (-2) loading 'app://app/'")
        },
      },
      start: async () => started.running,
    })

    // When the app launches
    await life.launch()

    // Then the crash is the one failure shown
    expect(shown.shown).toEqual([
      "splash",
      "failure: The backend stopped unexpectedly (exit code 1).",
    ])
  })

  it("stops a backend still starting when the app quits, quietly, with no failure", async () => {
    // Given a start that spawned its backend and stops it once told to give up
    const stops: string[] = []
    const shown = screens()
    let spawned: () => void = () => {}
    const isSpawned = new Promise<void>((resolve) => (spawned = resolve))
    const life = lifecycle({
      screens: shown,
      start: (signal) =>
        new Promise<Running>((_resolve, reject) => {
          spawned()
          signal.addEventListener("abort", () => {
            stops.push("stopped while starting")
            reject(signal.reason)
          })
        }),
    })
    const launched = life.launch()
    await isSpawned

    // When the app quits, releasing the backend, and waits for it to stop
    await life.release()?.stop()
    await launched

    // Then the starting backend was stopped, and only the splash ever showed
    expect(stops).toEqual(["stopped while starting"])
    expect(shown.shown).toEqual(["splash"])
    expect(life.release()).toBeNull()
  })

  it("stops a backend that became healthy just as the app quit, and opens no main window", async () => {
    // Given a start that finishes despite being told to give up
    const stops: string[] = []
    const shown = screens()
    let finish: (running: Running) => void = () => {}
    const life = lifecycle({
      screens: shown,
      start: () => new Promise<Running>((resolve) => (finish = resolve)),
    })
    const launched = life.launch()

    // When the app quits, and only then the backend answers healthy
    const stopping = life.release()?.stop()
    finish(backend(stops).running)
    await stopping
    await launched

    // Then that backend was stopped, and the main window never opened
    expect(stops).toEqual(["stopped"])
    expect(shown.shown).toEqual(["splash"])
  })
})

describe("the window a second launch focuses", () => {
  const win = (name: string, visible: boolean, destroyed = false) => ({
    name,
    isVisible: () => visible,
    isDestroyed: () => destroyed,
  })

  it("is the one on screen, not the main window still loading behind the splash", () => {
    // Given a main window loading out of sight, a splash on screen and no failure
    const windows = [win("main", false), null, win("splash", true)]

    // When the window to focus is picked
    const picked = shownWindow(windows)

    // Then it is the splash
    expect(picked?.name).toBe("splash")
  })

  it("is none when every window is gone or hidden", () => {
    // Given a destroyed window and a hidden one
    const windows = [win("failure", true, true), win("main", false)]

    // When the window to focus is picked
    const picked = shownWindow(windows)

    // Then there is none
    expect(picked).toBeUndefined()
  })
})
