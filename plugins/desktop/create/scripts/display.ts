/**
 * The command that runs [args] on a display: as they are where there is one, else under a virtual X
 * server on Linux, as on CI (https://www.electronjs.org/docs/latest/tutorial/testing-on-headless-ci).
 */
export function onDisplay(
  args: string[],
  {
    platform,
    env,
  }: { platform: NodeJS.Platform; env: Record<string, string | undefined> }
): string[] {
  return platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY
    ? ["xvfb-run", "--auto-servernum", ...args]
    : args
}
