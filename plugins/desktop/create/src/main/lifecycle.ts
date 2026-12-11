import { failureOf, type Failure } from "./failure.ts"

/** A backend the shell has seen healthy: it can be stopped, and says why when it exits otherwise. */
export type Running = {
  stop(): Promise<void>
  onExit(listener: (why: string) => void): void
}

/**
 * Starts the backend, resolving once it is healthy. Once [signal] aborts, the app is quitting:
 * a start stops any backend it spawned, then rejects.
 */
export type Start = (signal: AbortSignal) => Promise<Running>

/** The windows the app moves between. Each shows its own and closes the others. */
export type Screens = {
  splash(): void
  main(): Promise<void>
  failure(failure: Failure): void
}

/**
 * The app's life: the splash until [start] has the backend healthy, then the main window; the
 * failure window when it can't start, the main window can't load, or the backend later exits,
 * with no restart until the user asks for one. It owns the backend, starting or running, so
 * quitting stops it through release() alone. No call rejects: each failure is shown instead.
 */
export function lifecycle({
  screens,
  start,
}: {
  screens: Screens
  start: Start
}) {
  let current: Running | null = null
  let starting: { control: AbortController; done: Promise<void> } | null = null
  let restarting: Promise<void> | null = null

  /** Starts the backend, holding it as current only if the app didn't quit meanwhile. */
  async function started(signal: AbortSignal): Promise<Running | null> {
    let running: Running
    try {
      running = await start(signal)
    } catch (error) {
      if (!signal.aborted) screens.failure(failureOf(error))
      return null
    }
    if (signal.aborted) {
      await running.stop().catch(() => {})
      return null
    }
    current = running
    running.onExit((why) => {
      if (current !== running) return
      current = null
      screens.failure({ reason: why })
    })
    return running
  }

  async function launch(): Promise<void> {
    try {
      screens.splash()
      const control = new AbortController()
      const done = started(control.signal)
      starting = {
        control,
        done: done.then(
          () => {},
          () => {}
        ),
      }
      const running = await done
      if (starting?.control === control) starting = null
      if (!running) return
      try {
        await screens.main()
      } catch (error) {
        // A crash while it loaded has shown its own failure already.
        if (current === running) screens.failure(failureOf(error))
      }
    } catch (error) {
      screens.failure(failureOf(error))
    }
  }

  /**
   * Hands the backend over, to be stopped, so its exit is no crash: the running one, or one still
   * starting, which is told to give up. Null when there is neither.
   */
  function release(): { stop(): Promise<void> } | null {
    const running = current
    current = null
    const launching = starting
    starting = null
    if (!launching) return running
    launching.control.abort()
    return {
      stop: async () => {
        await launching.done
        await running?.stop()
      },
    }
  }

  /** Stops any backend, then launches again; a second call while one runs joins it. */
  function restart(): Promise<void> {
    restarting ??= (async () => {
      try {
        await release()?.stop()
        await launch()
      } catch (error) {
        screens.failure(failureOf(error))
      } finally {
        restarting = null
      }
    })()
    return restarting
  }

  return { launch, restart, release }
}

/** The window a second launch brings forward: the first that is open and on screen. */
export function shownWindow<
  W extends { isDestroyed(): boolean; isVisible(): boolean },
>(windows: (W | null)[]): W | undefined {
  return windows.find(
    (each): each is W => !!each && !each.isDestroyed() && each.isVisible()
  )
}
