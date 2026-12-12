import { ipcRenderer } from "electron"
import { wireApiKeyPage } from "./apikey-page.ts"

// The API key window's preload: it only asks for the key's status, a new key and a copy of it, and
// the main process checks each message came from the API key page
// (https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages).
window.addEventListener(
  "DOMContentLoaded",
  () => void wireApiKeyPage(document, (channel) => ipcRenderer.invoke(channel))
)
