import type { KeyStatus, NewKey } from "../main/apikey.ts"

/** The channels the API key page asks the main process on, and the only ones it answers from it. */
export const STATUS = "api-key:status"
export const GENERATE = "api-key:generate"
export const COPY = "api-key:copy"

type Shown = { textContent: string | null; hidden: boolean }
type Button = Shown & {
  disabled: boolean
  addEventListener(type: "click", listener: () => void): void
}

/** What the page says of a key that exists, by its prefix, and of none. */
const said = ({ exists, prefix, createdAt }: KeyStatus) =>
  exists
    ? `The key starting ${prefix} was generated ${createdAt}. It can't be shown again: regenerate it to get a new one.`
    : "There's no API key yet, so no script can call the API."

/** [error]'s message, without the "Error invoking remote method '…': Error: " Electron puts before it. */
const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
    ""
  )

/**
 * Wires the API key page in [doc] to the main process through [invoke]. Generate stays disabled
 * until the page knows whether a key exists, and while it can't ask, Retry asks again. Generate
 * shows a new key; once a key exists it is Regenerate, which first warns that scripts using the
 * current key will stop working and waits for a second click, or Cancel. Copy has the main process
 * copy the key, since a sandboxed page has no clipboard of its own. As the failure page's, the page
 * runs no script and the preload exposes nothing to it: it reaches the page's DOM itself.
 */
export async function wireApiKeyPage(
  doc: { getElementById(id: string): unknown },
  invoke: (channel: string) => Promise<unknown>
) {
  const [status, key, warning] = ["status", "key", "warning"].map(
    (id) => doc.getElementById(id) as Shown | null
  )
  const [generate, cancel, copy, retry] = [
    "generate",
    "cancel",
    "copy",
    "retry",
  ].map((id) => doc.getElementById(id) as Button | null)
  if (!status || !key || !warning || !generate || !cancel || !copy || !retry)
    return
  let current: KeyStatus | null = null
  let confirming = false
  const failed = (error: unknown) => {
    status.textContent = `Couldn't ask the backend: ${messageOf(error)}.`
  }
  const settle = () => {
    confirming = false
    warning.hidden = true
    cancel.hidden = true
    generate.textContent = current?.exists ? "Regenerate" : "Generate"
  }
  const show = (shown: KeyStatus) => {
    current = shown
    status.textContent = said(shown)
    settle()
  }
  const ask = async () => {
    retry.hidden = true
    generate.disabled = true
    try {
      show((await invoke(STATUS)) as KeyStatus)
      generate.disabled = false
    } catch (error) {
      failed(error)
      retry.hidden = false
    }
  }
  generate.addEventListener("click", () => {
    if (current?.exists && !confirming) {
      confirming = true
      warning.textContent = `Every script using the key starting ${current.prefix} will stop working. Regenerate it?`
      warning.hidden = false
      cancel.hidden = false
      generate.textContent = "Confirm regenerate"
      return
    }
    generate.disabled = true
    cancel.hidden = true
    void (invoke(GENERATE) as Promise<NewKey>)
      .then((made) => {
        key.textContent = made.key
        copy.disabled = false
        show({ exists: true, prefix: made.prefix, createdAt: made.createdAt })
        status.textContent = "Copy the key now: it won't be shown again."
      }, failed)
      .finally(() => {
        generate.disabled = false
        if (confirming) settle()
      })
  })
  cancel.addEventListener("click", settle)
  copy.addEventListener("click", () => void invoke(COPY).catch(failed))
  retry.addEventListener("click", () => void ask())
  await ask()
}
