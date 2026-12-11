import { ipcRenderer } from "electron"
import { wireButtons } from "./buttons.ts"

// The failure window's preload: it only sends Restart and Quit, and the main process checks each
// message came from the failure page (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
window.addEventListener("DOMContentLoaded", () =>
  wireButtons(document, (channel) => ipcRenderer.send(channel))
)
