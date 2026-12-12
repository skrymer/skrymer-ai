import type { MenuItemConstructorOptions } from "electron"
import { BACK_UP_ITEM, RESTORE_ITEM } from "./backup.ts"

/** The id of the Settings ▸ API key… item, by which the e2e tests click it. */
export const API_KEY_ITEM = "api-key"

/**
 * The app's menu: File ▸ Back up… and Restore…, which run [backUp] and [restore], then Electron's
 * own Quit, or Close on macOS, where Quit is the app menu's; Electron's own Edit, View and Window
 * menus, the app menu first on macOS (https://www.electronjs.org/docs/latest/api/menu#examples);
 * and Settings ▸ API key…, which runs [openApiKey].
 */
export function menuTemplate({
  openApiKey,
  backUp,
  restore,
  mac,
}: {
  openApiKey: () => void
  backUp: () => void
  restore: () => void
  mac: boolean
}): MenuItemConstructorOptions[] {
  return [
    ...(mac ? [{ role: "appMenu" } as const] : []),
    {
      label: "File",
      submenu: [
        { id: BACK_UP_ITEM, label: "Back up…", click: () => backUp() },
        { id: RESTORE_ITEM, label: "Restore…", click: () => restore() },
        { type: "separator" },
        mac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "Settings",
      submenu: [
        { id: API_KEY_ITEM, label: "API key…", click: () => openApiKey() },
      ],
    },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ]
}
