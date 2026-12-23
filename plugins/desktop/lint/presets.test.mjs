import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { ESLINT } from '../../web-e2e/lint/eslint-pin.mjs'

// The tests run the real ESLint through npx, so its first download happens before them.
before(() => execFileSync('npx', ['-y', ESLINT, '--version'], { stdio: 'ignore' }))

/** The lines each rule refuses in each of [files], a path to its lines of code, linted with the preset [file]'s [spread]; the lines of one rule when [rule] names it. */
function refused(file, spread, rule, files) {
  const dir = tempDir('eslint-desktop-')
  const config = `import { ${spread} } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, file)).href)}\n\nexport default [{ files: ['**/*.tsx'], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }, ...${spread}()]\n`
  for (const [path, lines] of Object.entries({ 'eslint.config.mjs': [config], ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), lines.join('\n'))
  }
  const { stdout, stderr } = spawnSync('npx', ['-y', ESLINT, '--format', 'json', '.'], { cwd: dir, encoding: 'utf8' })
  assert.ok(stdout, stderr)
  const results = JSON.parse(stdout).filter(({ filePath }) => !filePath.endsWith('eslint.config.mjs'))
  for (const { messages } of results) assert.deepEqual(messages.filter(({ fatal }) => fatal), [])
  return Object.fromEntries(results.map(({ filePath, messages }) => [filePath.slice(dir.length + 1), messages.filter(({ ruleId }) => ruleId.endsWith(`/${rule}`)).map(({ line }) => line)]))
}

const shell = (rule, files) => refused('eslint-shell.mjs', 'shellRules', rule, files)
const spa = (rule, files) => refused('eslint-spa.mjs', 'spaRules', rule, files)

test('a window without the shared preferences, or with one turned off anywhere in the main process, is refused', () => {
  // Given windows with no options, no preferences, their own ones and weakened ones, and a flag turned off in a module of its own
  const files = {
    'src/main/index.js': [
      'new BrowserWindow()',
      'new BrowserWindow({ width: 1 })',
      'new BrowserWindow({ webPreferences: { preload } })',
      'new BrowserWindow({ webPreferences: { ...webPreferences({ dev }), sandbox: false } })',
      'const options = { width: 1 }',
      'new electron.BrowserWindow(options)',
      'new BrowserWindow({ ...(parent ? { parent } : {}), width: 1 })',
      'new BrowserWindow({ webPreferences: dev ? { preload } : webPreferences({}) })',
    ],
    'src/main/preferences.js': ['export const preferences = { nodeIntegration: true }'],
  }

  // When they are linted
  const lines = shell('hardened-window', files)

  // Then each is refused, the weakened one for both its own preferences and the flag
  assert.deepEqual(lines, { 'src/main/index.js': [1, 2, 3, 4, 4, 6, 7, 8], 'src/main/preferences.js': [1] })
})

test('a window with the shared preferences passes, as do options this file can’t show and a unit test’s fake', () => {
  // Given windows taking webPreferences(…) directly, through a const and beside a spread, two whose options come from elsewhere, and a test weakening a fixture
  const files = {
    'src/main/index.js': [
      'new BrowserWindow({ webPreferences: webPreferences({ dev }) })',
      'const shared = webPreferences({ dev })',
      'new BrowserWindow({ ...(parent ? { parent } : {}), webPreferences: shared })',
      'new BrowserWindow(optionsFor(name))',
      'new BrowserWindow({ ...base, width: 1 })',
      'const hardened = { sandbox: true, nodeIntegration: false }',
    ],
    'src/main/security.test.js': ['const weak = { sandbox: false }'],
  }

  // When they are linted
  const lines = shell('hardened-window', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/main/index.js': [], 'src/main/security.test.js': [] })
})

test('an IPC handler that does anything before it checks its sender is refused', () => {
  // Given handlers with no check, a late one, no event at all, only the sender's window read, a named one, answers ignored or only logged, work before a check in a try, and one on a window's own ipc
  const files = {
    'src/main/index.js': [
      "ipcMain.handle('a', (event, path) => readFile(path))",
      "ipcMain.handle('b', (event, path) => { const text = readFile(path); if (!fromApp(event, url)) throw new Error('no'); return text })",
      "ipcMain.on('c', () => { app.quit() })",
      "ipcMain.handle('d', (event) => { const window = BrowserWindow.fromWebContents(event.sender); return choose(window) })",
      'function save(event, text) { write(text) }',
      "ipcMain.handle('e', save)",
      "ipcMain.handle('f', (event, path) => { fromApp(event, url); return readFile(path) })",
      "ipcMain.handle('g', (event, path) => { console.log(event.senderFrame.url); return readFile(path) })",
      "ipcMain.handle('h', (event, path) => { try { const text = readFile(path); if (!fromApp(event, url)) throw new Error('no'); return text } catch { return null } })",
      "ipcMain.handle('i', (event, path) => { if (!fromApp(event, url)) say('odd'); return readFile(path) })",
      "window.webContents.ipc.handle('j', (event, path) => readFile(path))",
    ],
  }

  // When they are linted
  const lines = shell('checked-sender', files)

  // Then each is refused where its handler is given
  assert.deepEqual(lines, { 'src/main/index.js': [1, 2, 3, 4, 6, 7, 8, 9, 10, 11] })
})

test('an IPC handler that checks its sender first passes, whichever way it checks, as does one this file can’t show', () => {
  // Given handlers checking with fromApp, a helper of their own, the frame's origin, the sender compared, and imported or wrapped ones
  const files = {
    'src/main/index.js': [
      "import { onSave } from './save.js'",
      "ipcMain.handle('a', (event) => { if (!fromApp(event, url)) throw new Error('no'); return 1 })",
      "ipcMain.handle('b', (event) => { fromKeyPage(event, 'b'); return 1 })",
      "ipcMain.on('c', (event) => { if (event.senderFrame?.origin !== ORIGIN) return; app.quit() })",
      "ipcMain.on('d', (event) => { if (event.sender !== window.webContents) return; app.quit() })",
      "ipcMain.handle('e', ({ senderFrame }) => (senderFrame?.origin === ORIGIN ? 1 : null))",
      "ipcMain.handle('f', onSave)",
      "ipcMain.handle('g', guarded(() => 1))",
      "ipcMain.on('h', () => {})",
      "ipcMain.removeHandler('a')",
      "ipcMain.on('i', (event) => { const { senderFrame } = event; if (senderFrame?.origin !== ORIGIN) return; app.quit() })",
      "ipcMain.on('j', ({ sender }) => { if (sender !== window.webContents) return; app.quit() })",
      "ipcMain.on('k', (event) => { if (event.sender.id !== window.webContents.id) return; app.quit() })",
      "ipcMain.on('l', (event) => { if (!isMainWindow(event.sender)) return; app.quit() })",
      "ipcMain.handle('m', (event) => { try { assertFromApp(event); return 1 } catch { return null } })",
      "ipcMain.on('n', (event) => { if (fromApp(event, url)) app.quit() })",
      "function fromKeyPage(event, channel) { if (!sent(event)) throw new Error(channel) }",
    ],
  }

  // When they are linted
  const lines = shell('checked-sender', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/main/index.js': [] })
})

test('a bridge that hands the page ipcRenderer, a channel of its choice or the raw event is refused', () => {
  // Given preloads exposing ipcRenderer whole, a method of it, a generic send inline, by name and through a helper, an alias, and listeners that pass on the event or its sender
  const files = {
    'src/preload/index.js': [
      "contextBridge.exposeInMainWorld('a', ipcRenderer)",
      "contextBridge.exposeInMainWorld('b', { ipcRenderer, invoke: ipcRenderer.invoke, on: ipcRenderer.on.bind(ipcRenderer) })",
      "contextBridge.exposeInMainWorld('c', { send: (channel, ...rest) => ipcRenderer.send(channel, ...rest) })",
      'const send = (name) => ipcRenderer.send(`app:${name}`)',
      'const api = { send }',
      "contextBridge.exposeInMainWorld('d', api)",
      "contextBridge.exposeInMainWorld('e', { onSaved: (callback) => ipcRenderer.on(SAVED, callback) })",
      "contextBridge.exposeInMainWorld('f', { onSaved: (callback) => { ipcRenderer.on(SAVED, (event, data) => callback(event, data)) } })",
      "contextBridge.exposeInMainWorld('g', { onSaved: (callback) => { ipcRenderer.on(SAVED, (...given) => callback(...given)) } })",
      "contextBridge.exposeInMainWorld('h', { get: () => ipcRenderer })",
      'const ipc = ipcRenderer',
      "contextBridge.exposeInMainWorld('i', { ipc })",
      'const call = (channel, ...given) => ipcRenderer.invoke(channel, ...given)',
      "contextBridge.exposeInMainWorld('j', { send: (channel, data) => call(channel, data) })",
      "contextBridge.exposeInMainWorld('k', { on: (cb) => { ipcRenderer.on(S, (event, data) => cb({ event, data })) } })",
      "contextBridge.exposeInMainWorld('l', { on: (cb) => { ipcRenderer.on(S, (event) => { cb(event.sender) }) } })",
      "contextBridge.exposeInMainWorld('m', { on: (cb) => { ipcRenderer.on(S, (event, data) => cb.call(null, event, data)) } })",
    ],
  }

  // When they are linted
  const lines = shell('narrow-bridge', files)

  // Then each is refused where the page's reach widens
  assert.deepEqual(lines, { 'src/preload/index.js': [1, 2, 2, 2, 3, 4, 7, 8, 9, 10, 12, 14, 15, 16, 17] })
})

test('a bridge of one function a channel passes, as does a preload that sends on a channel of its own code', () => {
  // Given named functions on fixed channels, an event kept back, a helper only the preload calls, an unsubscribe, and a page's buttons wired by the preload
  const files = {
    'src/preload/index.js': [
      'const call = (channel) => ipcRenderer.invoke(channel)',
      "contextBridge.exposeInMainWorld('desktop', {",
      '  ...desktopFrom(process.argv),',
      '  choose: () => ipcRenderer.invoke(CHOOSE),',
      "  save: (text) => ipcRenderer.invoke('notes:save', text),",
      '  list: () => call(LIST),',
      '  onSaved: (callback) => {',
      '    const listener = (_event, data) => callback(data)',
      '    ipcRenderer.on(SAVED, listener)',
      '    return () => ipcRenderer.off(SAVED, listener)',
      '  },',
      '})',
      'wireButtons(document, (channel) => ipcRenderer.send(channel))',
      "contextBridge.exposeInMainWorld('all', Object.fromEntries(['x', 'y'].map((name) => [name, (data) => ipcRenderer.invoke(name, data)])))",
      "contextBridge.exposeInMainWorld('ports', { onPort: (cb) => { ipcRenderer.on(PORT, (event) => cb(event.ports.length)) } })",
    ],
  }

  // When they are linted
  const lines = shell('narrow-bridge', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/preload/index.js': [] })
})

test('an error box is refused, and another dialog is not', () => {
  // Given an error box, a question and a folder chooser
  const files = { 'src/main/index.js': ["dialog.showErrorBox('No', 'It broke')", 'dialog.showMessageBox(window, question)', 'dialog.showOpenDialog(options)'] }

  // When they are linted
  const lines = shell('no-error-box', files)

  // Then only the error box is refused
  assert.deepEqual(lines, { 'src/main/index.js': [1] })
})

test('a URL opened outside the app without a check is refused, and a fixed or a checked one is not', () => {
  // Given a URL opened as given, one only tested for being there or for being new, one checked without stopping, beside another https: string, and in a handler's argument
  const unchecked = {
    'src/main/open.js': [
      'const open = (url) => shell.openExternal(url)',
      'function maybe(url) { if (url) shell.openExternal(url) }',
      'function once(url) { if (seen.has(url)) return; shell.openExternal(url) }',
      "function noted(url) { if (new URL(url).protocol !== 'https:') log(url); shell.openExternal(url) }",
      "function beside(url) { log('https://docs.example.com'); shell.openExternal(url) }",
      'function parsed(text) { const url = new URL(text); shell.openExternal(url.href) }',
    ],
  }
  // And URLs of a fixed scheme, however they are built, checked each usual way first, or from a constant this file can't show
  const checked = {
    'src/main/links.js': [
      "import { DOCS } from './urls.js'",
      "const BASE = 'https://example.com'",
      "const ALLOWED = new Set(['https:', 'mailto:'])",
      "const docs = () => shell.openExternal('https://example.com/docs')",
      'const page = (name) => shell.openExternal(`${BASE}/docs/${name}`)',
      "const joined = (name) => shell.openExternal(BASE + '/' + name + '/x')",
      'const mail = (to) => shell.openExternal(`mailto:${to}`)',
      'const imported = () => shell.openExternal(DOCS)',
      "function compared(url) { if (new URL(url).protocol !== 'https:') throw new Error('no'); return shell.openExternal(url) }",
      "function listed(url) { if (!ALLOWED.has(new URL(url).protocol)) throw new Error('no'); return shell.openExternal(url) }",
      "function derived(text) { const url = new URL(text); const { protocol } = url; if (protocol !== 'https:') return; void shell.openExternal(url.href) }",
      'function asked(url) { if (!isAllowed(url)) return; void shell.openExternal(url) }',
      'const short = (url) => isAllowed(url) && shell.openExternal(url)',
      'const pattern = (url) => { if (!/^https:/.test(url)) return; shell.openExternal(url) }',
      "const starts = (url) => { if (url.startsWith('https://')) shell.openExternal(url) }",
      'function asserted(url) { assertHttps(url); shell.openExternal(url) }',
    ],
  }

  // When they are linted
  const lines = shell('checked-external-url', { ...unchecked, ...checked })

  // Then only the unchecked ones are refused
  assert.deepEqual(lines, { 'src/main/links.js': [], 'src/main/open.js': [1, 2, 3, 4, 5, 6] })
})

test('a spec importing the runner’s own test or expect is refused, and the support file is not', () => {
  // Given a spec importing test and expect from Playwright, one importing another value, and the support file extending test
  const files = {
    'e2e/notes.spec.js': ["import { test, expect as check } from '@playwright/test'"],
    'e2e/app.spec.js': ["import { devices } from '@playwright/test'", "import { expect, test } from './support/app.js'"],
    'e2e/support/app.js': ["import { test as base, expect } from '@playwright/test'"],
  }

  // When they are linted
  const lines = shell('fixtures-test', files)

  // Then only the first spec is refused, for each
  assert.deepEqual(lines, { 'e2e/notes.spec.js': [1, 1], 'e2e/app.spec.js': [], 'e2e/support/app.js': [] })
})

test('a request to the loopback address is refused, however its URL is built', () => {
  // Given requests by string, template, a const base, a fallback, a client's method, a socket and a client's base URL
  const files = {
    'src/api.js': [
      "fetch('http://127.0.0.1:47123/api/notes')",
      'fetch(`http://localhost:${port}/api/notes`)',
      "const BASE = import.meta.env.VITE_API ?? 'http://localhost:47123'",
      'window.fetch(`${BASE}/api/notes`)',
      "fetch(BASE + '/api/notes')",
      "axios.get('http://localhost:47123/api/notes')",
      "new WebSocket('ws://localhost:47123/api/live')",
      "client.setConfig({ baseUrl: 'http://127.0.0.1:47123' })",
      "fetch(new URL('/api/notes', 'http://localhost:47123'))",
      "fetch(new URL('/api/notes', 'http://localhost:47123').href)",
      "axios({ url: 'http://localhost:47123/api/notes' })",
      "axios.defaults.baseURL = 'http://localhost:47123'",
    ],
  }

  // When they are linted
  const lines = spa('relative-api', files)

  // Then each is refused
  assert.deepEqual(lines, { 'src/api.js': [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12] })
})

test('a relative URL passes, as does a loopback address that is only shown, another host, and a test', () => {
  // Given relative calls, an address in a placeholder, a host whose name begins like the loopback one, and a test's own URL
  const files = {
    'src/Notes.tsx': ["fetch('/api/notes')", 'const field = <input placeholder="http://localhost:11434" />', "const help = 'http://localhost:11434 is the default'", "fetch('https://localhost.example/x')", "new URL('/api/x', 'http://localhost').pathname"],
    'src/Notes.test.tsx': ["fetch('http://localhost:3000/api/notes')"],
  }

  // When they are linted
  const lines = spa('relative-api', files)

  // Then none is refused
  assert.deepEqual(lines, { 'src/Notes.tsx': [], 'src/Notes.test.tsx': [] })
})

test('an Authorization header is refused, and a field of the app’s own data by that name is not', () => {
  // Given the header in an object, in lower case, in Headers and set by method, and then the app's own authorization data
  const files = {
    'src/api.js': [
      'fetch(url, { headers: { Authorization: `Bearer ${token}` } })',
      "fetch(url, { headers: { 'authorization': token } })",
      "headers.set('Authorization', token)",
      'new Headers({ authorization: token })',
      'config.headers.Authorization = token',
      "axios.defaults.headers.common['authorization'] = token",
      "order.authorization = 'settled'",
      "const order = { authorization: 'pending', total: 3 }",
      "if (headers.get('Authorization')) log()",
      'const { Authorization } = given',
    ],
  }

  // When they are linted
  const lines = spa('no-credentials', files)

  // Then only the six that send it are refused
  assert.deepEqual(lines, { 'src/api.js': [1, 2, 3, 4, 5, 6] })
})

test('a style element without a nonce is refused, and the style prop or an element with the nonce is not', () => {
  // Given style elements rendered and created without a nonce, and then the style prop, a nonce in JSX and one set by hand
  const files = {
    'src/Chart.tsx': [
      'const theme = <style>{css}</style>',
      "const made = () => { const el = document.createElement('style'); document.head.append(el) }",
      "const chart = <div style={{ '--color-sales': colour }} />",
      'const nonced = <style nonce={getNonce()}>{css}</style>',
      "const set = () => { const el = document.createElement('style'); el.nonce = getNonce(); document.head.append(el) }",
      "const other = document.createElement('div')",
    ],
  }

  // When they are linted
  const lines = spa('no-style-element', files)

  // Then only the first two are refused
  assert.deepEqual(lines, { 'src/Chart.tsx': [1, 2] })
})

test("a Radix viewport that injects a style element is refused without a nonce, whichever way it is imported, and another component's viewport is not", () => {
  // Given Select's and ScrollArea's viewports from each package and by name, then ones with a nonce, one whose props may hold it, and other viewports
  const files = {
    'src/ui.tsx': [
      'import { Select as SelectPrimitive, ScrollArea, NavigationMenu } from "radix-ui"',
      'import * as Area from "@radix-ui/react-scroll-area"',
      'import { SelectViewport, Viewport as Items } from "@radix-ui/react-select"',
      'import { Viewport } from "./viewport"',
      'export const refused = [',
      '  <SelectPrimitive.Viewport className="p-1" />,',
      '  <ScrollArea.Viewport />,',
      '  <Area.Viewport />,',
      '  <SelectViewport />,',
      '  <Items />,',
      ']',
      'export const passed = [',
      '  <SelectPrimitive.Viewport nonce={getNonce()} />,',
      '  <Area.ScrollAreaViewport {...props} />,',
      '  <NavigationMenu.Viewport />,',
      '  <SelectPrimitive.Trigger />,',
      '  <Viewport />,',
      ']',
    ],
    'src/namespace.tsx': ['import * as Radix from "radix-ui"', 'export const a = <Radix.Select.Viewport />', 'export const b = <Radix.Select.Viewport nonce={nonce} />'],
  }

  // When they are linted
  const lines = spa('nonce-to-viewport', files)

  // Then each without a nonce is refused
  assert.deepEqual(lines, { 'src/ui.tsx': [6, 7, 8, 9, 10], 'src/namespace.tsx': [2] })
})

test("sonner's Toaster is refused without sonner's stylesheet, and a file that only raises toasts is not", () => {
  // Given a Toaster alone, one beside the stylesheet, and a file that imports toast
  const files = {
    'src/bare.tsx': ['import { Toaster as Sonner } from "sonner"'],
    'src/styled.tsx': ['import { Toaster } from "sonner"', 'import "sonner/dist/styles.css"'],
    'src/save.tsx': ['import { toast } from "sonner"'],
  }

  // When they are linted
  const lines = spa('sonner-stylesheet', files)

  // Then only the first is refused
  assert.deepEqual(lines, { 'src/bare.tsx': [1], 'src/styled.tsx': [], 'src/save.tsx': [] })
})

test('the presets add no file to what ESLint lints, beyond those the scaffolds give a parser', () => {
  // Given TypeScript in extensions the scaffolds' configs give no parser
  const odd = ['export const x: number = 1']

  // When a shell and an SPA holding them are linted
  const [main, page] = [shell('hardened-window', { 'src/main/a.mts': odd, 'src/main/b.js': ['run()'] }), spa('relative-api', { 'src/a.mts': odd, 'src/b.js': ['run()'] })]

  // Then they are left out, as they were before
  assert.deepEqual([main, page], [{ 'src/main/b.js': [] }, { 'src/b.js': [] }])
})
