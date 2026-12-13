import type { MenuItemConstructorOptions } from "electron"
import { describe, expect, it } from "vitest"
// <backup>
import { BACK_UP_ITEM, RESTORE_ITEM } from "./backup.ts"
// </backup>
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

/** Menu actions that do nothing. */
const NONE = {
  openApiKey: () => {},
  // <backup>
  backUp: () => {},
  restore: () => {},
  // </backup>
}

describe("the app's menu", () => {
  // <backup>
  it("has File ▸ Back up… and File ▸ Restore…, which run the backup and the restore, then Quit", () => {
    // Given a menu whose backup and restore are recorded
    const ran: string[] = []
    const template = menuTemplate({
      ...NONE,
      backUp: () => ran.push("back up"),
      restore: () => ran.push("restore"),
      mac: false,
    })

    // When each item is clicked
    const [backUp, restore] = [BACK_UP_ITEM, RESTORE_ITEM].map((id) =>
      find(template, id)
    )
    ;(backUp?.click as () => void)()
    ;(restore?.click as () => void)()

    // Then both sit under File, read Back up… and Restore…, ran theirs, and Quit follows them
    const file = template.find(({ label }) => label === "File")
    const items = file?.submenu as MenuItemConstructorOptions[]
    expect(items.map(({ id, role, type }) => id ?? role ?? type)).toEqual([
      BACK_UP_ITEM,
      RESTORE_ITEM,
      "separator",
      "quit",
    ])
    expect([backUp?.label, restore?.label]).toEqual(["Back up…", "Restore…"])
    expect(ran).toEqual(["back up", "restore"])
  })
  // </backup>

  it("closes the window, not the app, from File on macOS, where Quit is the app menu's", () => {
    // Given the menu on macOS

    // When its File menu is read
    const file = menuTemplate({ ...NONE, mac: true }).find(
      ({ label }) => label === "File"
    )

    // Then it ends in Close rather than Quit
    expect((file?.submenu as MenuItemConstructorOptions[]).at(-1)?.role).toBe(
      "close"
    )
  })

  it("has Settings ▸ API key…, which opens the API key window", () => {
    // Given a menu whose API key item is recorded instead of opening a window
    let opened = 0
    const template = menuTemplate({
      ...NONE,
      openApiKey: () => opened++,
      mac: false,
    })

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

  it("keeps Electron's own menus beside File and Settings, the app menu first on macOS", () => {
    // Given the menu on Linux and on macOS
    const [linux, mac] = [false, true].map((onMac) =>
      menuTemplate({ ...NONE, mac: onMac })
    )

    // When their menus are named
    const names = (template: MenuItemConstructorOptions[]) =>
      template.map(({ role, label }) => role ?? label)

    // Then each has the edit and window menus, and only macOS the app menu
    expect(names(linux!)).toEqual([
      "File",
      "editMenu",
      "Settings",
      "viewMenu",
      "windowMenu",
    ])
    expect(names(mac!)[0]).toBe("appMenu")
  })
})
