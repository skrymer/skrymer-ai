/** What the renderer may read from the shell: window.desktop, absent in a browser, so the SPA checks for it. */
export type Desktop = { version: string }

/** The app's version from the arguments the main process passed ([argv]), or "unknown". */
export function desktopFrom(argv: string[]): Desktop {
  const flag = argv.find((arg) => arg.startsWith("--desktop-version="))
  return { version: flag?.slice("--desktop-version=".length) || "unknown" }
}
