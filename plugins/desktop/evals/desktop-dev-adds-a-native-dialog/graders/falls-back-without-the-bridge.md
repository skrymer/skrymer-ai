---
type: llm
focus: { source: file, path: frontend/src/ExportSettings.tsx }
---

The export settings component offers a "Choose…" button that opens the folder dialog through `window.desktop` (read directly, or through a small helper it imports from another frontend module), and still works when `window.desktop`, or its folder function, is missing, as in a browser or a test: it keeps the text field usable, and either hides the button or leaves it doing nothing harmful, and never throws for want of the bridge. It does not import Electron, `ipcRenderer` or a Node module. When the component calls a helper from another file, judge the component's own handling: pass if it guards on the helper saying no dialog is available (for example `undefined` or `null`) or the helper is named as optional, fail if it calls `window.desktop.<fn>()` with no check at all.
