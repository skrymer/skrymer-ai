import { defineConfig } from "electron-vite"

// electron-vite builds the main process and the preload only: the window renders ../frontend, the
// React SPA, from its own Vite dev server in dev and from its build through app:// otherwise.
export default defineConfig({
  main: {},
  // A sandboxed preload can't be an ES module, so it is built as CommonJS
  // (https://www.electronjs.org/docs/latest/tutorial/esm#preload-scripts). The main window's
  // preload bridges window.desktop; the failure window's wires its Restart and Quit buttons, and
  // the API key window's its Generate and Copy buttons.
  preload: {
    build: {
      rolldownOptions: {
        input: {
          index: "src/preload/index.ts",
          failure: "src/preload/failure.ts",
          "api-key": "src/preload/api-key.ts",
        },
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
})
