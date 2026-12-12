import type { MenuItemConstructorOptions } from "electron"
import { describe, expect, it } from "vitest"
import { API_KEY_ITEM, menuTemplate } from "./menu.ts"

/** The item [id] anywhere in [items], else undefined. */
function find(
  items: MenuItemConstructorOptions[],
  id: string
): MenuItemConstructorOptions | undefined {
  for (const item of items) {
    if (item.id === id) return item
    const found = Array.isArray(item.submenu)
      ? find(item.submenu, id)
      : undefined
    if (found) return found
  }
  return undefined
}

describe("the app's menu", () => {
  it("has Settings ▸ API key…, which opens the API key window", () => {
    // Given a menu whose API key item is recorded instead of opening a window
    let opened = 0
    const template = menuTemplate({ openApiKey: () => opened++, mac: false })

    // When its API key item is clicked
    const item = find(template, API_KEY_ITEM)
    ;(item?.click as () => void)()

    // Then it sits under Settings, reads API key…, and opened the window
    const settings = template.find(({ label }) => label === "Settings")
    expect(
      find(settings?.submenu as MenuItemConstructorOptions[], API_KEY_ITEM)
    ).toBe(item)
    expect(item?.label).toBe("API key…")
    expect(opened).toBe(1)
  })

  it("keeps Electron's own menus, the app menu first on macOS", () => {
    // Given the menu on Linux and on macOS
    const [linux, mac] = [false, true].map((onMac) =>
      menuTemplate({ openApiKey: () => {}, mac: onMac })
    )

    // When their menus are named
    const names = (template: MenuItemConstructorOptions[]) =>
      template.map(({ role, label }) => role ?? label)

    // Then each has the edit and window menus, and only macOS the app menu
    expect(names(linux!)).toEqual([
      "fileMenu",
      "editMenu",
      "Settings",
      "viewMenu",
      "windowMenu",
    ])
    expect(names(mac!)[0]).toBe("appMenu")
  })
})
