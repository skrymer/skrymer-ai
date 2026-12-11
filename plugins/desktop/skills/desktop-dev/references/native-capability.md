# A native capability, end to end: choosing a folder

The four parts of [the skill's recipe](../SKILL.md#adding-a-native-capability), for a folder the
user picks with the system's dialog. Every capability follows the same shape: a dialog, a menu,
a notification, the clipboard. Write each part test-first.

## 1. The main process: one channel, its sender checked

The logic goes in a module of its own, `desktop/src/main/dialogs.ts`, with Electron's dialog
passed in, so a Vitest test drives it with a fake:

```ts
import type { OpenDialogOptions, OpenDialogReturnValue } from "electron"

/** The channel the renderer asks for an export folder on. */
export const CHOOSE_EXPORT_FOLDER = "dialog:choose-export-folder"

/** The folder the user picks with [show], the system's dialog, or null when they cancel. */
export async function chooseFolder(
  show: (options: OpenDialogOptions) => Promise<OpenDialogReturnValue>
): Promise<string | null> {
  const { canceled, filePaths } = await show({
    title: "Choose an export folder",
    properties: ["openDirectory", "createDirectory"],
  })
  return canceled ? null : (filePaths[0] ?? null)
}
```

`index.ts` registers the handler once, beside the others. It checks the sender before anything
else (checklist item 17):

```ts
import { BrowserWindow, dialog, ipcMain } from "electron"
import { CHOOSE_EXPORT_FOLDER, chooseFolder } from "./dialogs.ts"
import { fromApp } from "./security.ts"

ipcMain.handle(CHOOSE_EXPORT_FOLDER, (event) => {
  if (!fromApp(event, current?.devUrl ?? null))
    throw new Error(`${CHOOSE_EXPORT_FOLDER} refused from outside the app`)
  const window = BrowserWindow.fromWebContents(event.sender)
  return chooseFolder((options) =>
    window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options)
  )
})
```

A handler that takes arguments validates each one: a string of bounded length, one of a fixed
set of values, never a path to read or a command to run as given.

## 2. The preload: one named function

`src/preload/desktop.ts` types what the renderer gets:

```ts
export type Desktop = {
  version: string
  chooseExportFolder(): Promise<string | null>
}
```

`src/preload/index.ts` exposes it, each function wrapping its one channel. Never `ipcRenderer`
itself, and never a `send(channel)` the page picks the channel of (checklist item 20):

```ts
import { contextBridge, ipcRenderer } from "electron"
import { CHOOSE_EXPORT_FOLDER } from "../main/dialogs.ts"
import { desktopFrom, type Desktop } from "./desktop.ts"

contextBridge.exposeInMainWorld("desktop", {
  ...desktopFrom(process.argv),
  chooseExportFolder: () => ipcRenderer.invoke(CHOOSE_EXPORT_FOLDER),
} satisfies Desktop)
```

The preload imports only the channel's name from `dialogs.ts`, and the type imports are erased, so
nothing of the main process's code goes into the sandboxed preload.

## 3. The SPA: optional, with a fallback

In `frontend/`, the SPA declares `window.desktop` as optional, in one module, and asks for it there:

```ts
// frontend/src/lib/desktop.ts
/** What the desktop shell gives the SPA; missing in a browser, so every use checks for it. */
export type Desktop = {
  version: string
  chooseExportFolder?: () => Promise<string | null>
}

export const desktop = (): Desktop | undefined =>
  (window as Window & { desktop?: Desktop }).desktop
```

The component offers the native dialog when there is one, and a plain field when there isn't, so
the page still works in a browser, where verify walks it:

```tsx
const choose = desktop()?.chooseExportFolder
return choose ? (
  <Button onClick={async () => setFolder((await choose()) ?? folder)}>Choose export folder…</Button>
) : (
  <Input aria-label="Export folder" value={folder} onChange={(e) => setFolder(e.target.value)} />
)
```

Its component tests cover both paths: one with a stub `window.desktop` set in the test, and one
without it.

## 4. Tests

- `desktop/src/main/dialogs.test.ts` covers `chooseFolder` with a fake `show`: the folder picked,
  and `null` on cancel.
- `desktop/src/main/security.test.ts` already covers `fromApp`.
- `frontend/` gets a component test for the button with the bridge, and for the field without it.
- An end-to-end test in `desktop/e2e/` is worth it only for a flow the units can't prove. A native
  dialog can't be clicked from Playwright, so stub it in the main process with
  `app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ["/tmp/x"] }) })`.

Never reach for `nodeIntegration`, `remote`, a disabled sandbox or an `ipcRenderer` exposed whole,
even for a prototype: setup's `--check` reports a weakened window as drift.
