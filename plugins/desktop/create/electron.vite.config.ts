import { defineConfig } from "electron-vite"

// electron-vite builds the main process and the preload only: the window renders ../frontend, the
// React SPA, from its own Vite dev server in dev and from its build through app:// otherwise.
export default defineConfig({
  main: {},
  // A sandboxed preload can't be an ES module, so it is built as CommonJS
  // (https://www.electronjs.org/docs/latest/tutorial/esm#preload-scripts).
  preload: {
    build: {
      rolldownOptions: {
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
})
