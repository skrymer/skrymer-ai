import { contextBridge } from "electron"
import { desktopFrom } from "./desktop.ts"

// A sandboxed preload reaches only a few Node APIs; process.argv is among them
// (https://www.electronjs.org/docs/latest/tutorial/sandbox#preload-scripts).
contextBridge.exposeInMainWorld("desktop", desktopFrom(process.argv))
