import type { MenuItemConstructorOptions } from "electron"

/** The id of the Settings ▸ API key… item, by which the e2e tests click it. */
export const API_KEY_ITEM = "api-key"

/**
 * The app's menu: Electron's own File, Edit, View and Window menus, the app menu first on macOS
 * (https://www.electronjs.org/docs/latest/api/menu#examples), and Settings ▸ API key…, which runs
 * [openApiKey].
 */
export function menuTemplate({
  openApiKey,
  mac,
}: {
  openApiKey: () => void
  mac: boolean
}): MenuItemConstructorOptions[] {
  return [
    ...(mac ? [{ role: "appMenu" } as const] : []),
    { role: "fileMenu" },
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
