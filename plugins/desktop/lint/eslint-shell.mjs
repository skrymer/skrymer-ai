/**
 * The desktop pack's ESLint preset for the Electron shell: the rules of desktop:desktop-dev and
 * desktop:desktop-e2e that the finished code shows (ADR 0059). It is a plugin of its own rules, so it
 * needs no package, and no `no-restricted-syntax` of the project's replaces it.
 *
 *   import { shellRules } from '<this file>'
 *   export default [...yourConfig, ...shellRules()]
 *
 * A shell linting with a flat ESLint config gets this file as `eslint/shell-rules.mjs`: `/core:setup`
 * copies it in and rewrites it to its release's, and its check reports a copy that differs (ADR
 * 0044). Change this file, not a project's copy.
 *
 * A rule reports only what the file shows: options, a handler or a bridge it can't read here, such as
 * one imported from another module, passes.
 *
 * Options:
 *   mainFiles     the main process's globs
 *   preloadFiles  the preloads' globs
 *   specFiles     the end-to-end specs' globs
 */

export const DEFAULT_MAIN_FILES = ['src/main/**/*.{js,mjs,cjs,ts,mts,cts}']
export const DEFAULT_PRELOAD_FILES = ['src/preload/**/*.{js,mjs,cjs,ts,mts,cts}']
export const DEFAULT_SPEC_FILES = ['e2e/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}']
/** Unit tests, whose fakes and fixtures the rules on the shell's own code don't judge. */
const UNIT_TESTS = ['**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}']

const CHECKLIST = 'https://www.electronjs.org/docs/latest/tutorial/security'
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])
const isFunction = (node) => FUNCTIONS.has(node?.type)

/** The name of the property [node], a member or an object's property, spells out, else null. */
const keyOf = (node) => {
  const key = node.type === 'MemberExpression' ? node.property : node.key
  return !node.computed && key?.type === 'Identifier' ? key.name : (key?.value ?? null)
}

/** Whether [node] names [name], as `ipcMain` or as a member, `electron.ipcMain`. */
const names = (node, name) => (node.type === 'Identifier' ? node.name === name : node.type === 'MemberExpression' && keyOf(node) === name)

/** The method [call] calls on [object], `handle` for `ipcMain.handle(…)`, else null. */
const methodOn = (call, object) => (call.callee.type === 'MemberExpression' && names(call.callee.object, object) ? keyOf(call.callee) : null)

function* ancestors(node) {
  for (let at = node.parent; at; at = at.parent) yield at
}

/** [node] and every node under it. */
function* within(context, node) {
  yield node
  for (const key of context.sourceCode.visitorKeys[node.type] ?? []) {
    for (const child of [node[key]].flat()) if (child) yield* within(context, child)
  }
}

/** The variable the identifier [node] names where it stands, or null. */
function variableOf(context, node) {
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) if (scope.set.has(node.name)) return scope.set.get(node.name)
  return null
}

/** What [node] stands for: the value of a const or the function it names in this file, without an `await` or a type assertion around it. */
function resolve(context, node) {
  if (node.type === 'AwaitExpression') return resolve(context, node.argument)
  if (/^TS(?:As|NonNull|Satisfies)Expression$/.test(node.type)) return resolve(context, node.expression)
  const definition = node.type === 'Identifier' ? variableOf(context, node)?.defs[0] : null
  if (definition?.type === 'FunctionName') return definition.node
  const isConst = definition?.type === 'Variable' && definition.parent.kind === 'const' && definition.node.id.type === 'Identifier' && definition.node.init
  return isConst ? resolve(context, definition.node.init) : node
}

/** The function whose parameter the identifier [node] names, or null. */
function takenBy(context, node) {
  const definition = node.type === 'Identifier' ? variableOf(context, node)?.defs[0] : null
  return definition?.type === 'Parameter' ? definition.node : null
}

/** The names the pattern [node], a parameter, binds. */
const boundBy = (context, node) => new Set([...within(context, node)].filter(({ type }) => type === 'Identifier').map(({ name }) => name))

/** What turns a window's hardening off, by the value that does. */
const WEAKENED = { contextIsolation: false, sandbox: false, webSecurity: false, nodeIntegration: true, nodeIntegrationInWorker: true, nodeIntegrationInSubFrames: true, allowRunningInsecureContent: true, webviewTag: true }

const hardenedWindow = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      preferences: `Give every window webPreferences: webPreferences({ … }) from src/main/security.ts. A window with its own preferences, or none, misses a setting of the hardening that keeps a compromised page out of Node (desktop:desktop-dev, ${CHECKLIST}).`,
      weakened: `Don't set {{name}}: {{value}}: it takes away what keeps a compromised page out of Node and the user's files. Give the page what it needs through the preload bridge instead (desktop:desktop-dev, ${CHECKLIST}).`,
    },
  },
  create(context) {
    return {
      NewExpression(node) {
        if (!names(node.callee, 'BrowserWindow') && !names(node.callee, 'WebContentsView')) return
        const options = node.arguments[0] && resolve(context, node.arguments[0])
        if (options && options.type !== 'ObjectExpression') return
        const own = options?.properties.find((property) => property.type === 'Property' && keyOf(property) === 'webPreferences')
        // A spread of options built elsewhere may hold them.
        if (!own && options?.properties.some((property) => property.type !== 'Property' && !onlyKnown(context, property.argument))) return
        const value = own && resolve(context, own.value)
        if (value?.type === 'CallExpression' ? names(value.callee, 'webPreferences') : value && value.type !== 'ObjectExpression') return
        context.report({ node: own ?? node, messageId: 'preferences' })
      },
      Property(node) {
        const name = keyOf(node)
        if (Object.hasOwn(WEAKENED, name) && node.value.type === 'Literal' && node.value.value === WEAKENED[name]) context.report({ node, messageId: 'weakened', data: { name, value: String(node.value.value) } })
      },
    }
  },
}

/** Whether [node], a spread's argument, is written out here with no webPreferences in it, as `parent ? { parent } : {}` is. */
function onlyKnown(context, node) {
  const value = resolve(context, node)
  if (value.type === 'ConditionalExpression') return onlyKnown(context, value.consequent) && onlyKnown(context, value.alternate)
  if (value.type === 'LogicalExpression') return onlyKnown(context, value.right)
  return value.type === 'ObjectExpression' && value.properties.every((property) => property.type === 'Property' && keyOf(property) !== 'webPreferences')
}

const checkedSender = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      unchecked: `Check who sent this message in the handler's first statement: if (!fromApp(event, devUrl)) throw new Error(…), from src/main/security.ts. Any page that gets into a window can send on the channel, so a handler that acts first serves it too (desktop:desktop-dev, ${CHECKLIST}#17-validate-the-sender-of-all-ipc-messages).`,
    },
  },
  create(context) {
    /** Whether [statement] checks the sender [event], the handler's first parameter, holds. */
    const checks = (statement, event) => {
      const bound = boundBy(context, event)
      const holds = (node) => node?.type === 'Identifier' && bound.has(node.name)
      return [...within(context, statement)].some((node) => {
        // fromApp(event, …), or a check of the project's own named for the sender.
        if (node.type === 'CallExpression') return /from|sender|trusted|origin/i.test(node.callee.name ?? keyOf(node.callee) ?? '') && node.arguments.some((argument) => event.type === 'Identifier' && holds(argument))
        if (node.type === 'MemberExpression') return holds(node.object) && (keyOf(node) === 'senderFrame' || (keyOf(node) === 'sender' && node.parent.type === 'BinaryExpression'))
        return event.type === 'ObjectPattern' && node.type === 'Identifier' && node.name === 'senderFrame' && bound.has('senderFrame')
      })
    }
    return {
      CallExpression(node) {
        if (!/^(?:handle|handleOnce|on|once)$/.test(methodOn(node, 'ipcMain') ?? '') || !node.arguments[1]) return
        const handler = resolve(context, node.arguments[1])
        if (!isFunction(handler)) return
        const event = handler.params[0]
        // Its parameters are read from the function, so a rest parameter, whose event has no name, isn't judged.
        if (event?.type === 'RestElement') return
        const first = handler.body.type === 'BlockStatement' ? handler.body.body[0] : handler.body
        if (first && !(event && checks(first, event))) context.report({ node: node.arguments[1], messageId: 'unchecked' })
      },
    }
  },
}

const narrowBridge = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      whole: `Don't hand ipcRenderer, or a method of it, to the page: it could then send on every channel. Expose one named function per channel: chooseFolder: () => ipcRenderer.invoke(CHOOSE_FOLDER) (desktop:desktop-dev, ${CHECKLIST}#20-do-not-expose-electron-apis-to-untrusted-web-content).`,
      channel: `Don't let the page pick the channel: it could then send on every one. Expose one named function per channel, with the channel fixed here (desktop:desktop-dev, ${CHECKLIST}#20-do-not-expose-electron-apis-to-untrusted-web-content).`,
      event: `Don't pass the page's callback the raw event, whose sender is ipcRenderer itself. Pass on the data alone: ipcRenderer.on(CHANNEL, (_event, data) => callback(data)) (desktop:desktop-dev, ${CHECKLIST}#20-do-not-expose-electron-apis-to-untrusted-web-content).`,
    },
  },
  create(context) {
    /** Every node the page gets from [node], an exposed value: written there, or in a function of this file it names. */
    function* exposed(node, seen = new Set()) {
      const value = resolve(context, node)
      if (seen.has(value)) return
      seen.add(value)
      for (const each of within(context, value)) {
        yield each
        const handed = each.type === 'Property' ? each.value : each.type === 'SpreadElement' ? each.argument : null
        if (handed?.type === 'Identifier' && resolve(context, handed) !== handed) yield* exposed(handed, seen)
      }
    }
    /** Whether the [listener] passes the event on to a callback the page gave. */
    const leaksEvent = (listener) => {
      if (takenBy(context, listener)) return true
      const own = resolve(context, listener)
      if (!isFunction(own) || !own.params[0]) return false
      const event = own.params[0].type === 'RestElement' ? own.params[0].argument : own.params[0]
      if (event.type !== 'Identifier') return false
      return [...within(context, own.body)].some(
        (node) =>
          node.type === 'CallExpression' &&
          node.callee.type === 'Identifier' &&
          ![null, own].includes(takenBy(context, node.callee)) &&
          node.arguments.some((argument) => (argument.type === 'SpreadElement' ? argument.argument : argument).name === event.name)
      )
    }
    return {
      CallExpression(node) {
        if (methodOn(node, 'contextBridge') !== 'exposeInMainWorld' || !node.arguments[1]) return
        const reported = new Set()
        const report = (at, messageId) => {
          if (!reported.has(at)) context.report({ node: at, messageId })
          reported.add(at)
        }
        if (names(node.arguments[1], 'ipcRenderer')) return report(node.arguments[1], 'whole')
        for (const each of exposed(node.arguments[1])) {
          if (each.type === 'Property' || each.type === 'SpreadElement' || each.type === 'ReturnStatement') {
            const handed = each.type === 'Property' ? each.value : each.argument
            const method = handed?.type === 'MemberExpression' && names(handed.object, 'ipcRenderer')
            const bound = handed?.type === 'CallExpression' && keyOf(handed.callee) === 'bind' && handed.callee.object?.type === 'MemberExpression' && names(handed.callee.object.object, 'ipcRenderer')
            if (handed && (names(handed, 'ipcRenderer') || method || bound)) report(handed, 'whole')
          }
          if (each.type !== 'CallExpression' || !methodOn(each, 'ipcRenderer') || !each.arguments.length) continue
          if ([...within(context, each.arguments[0])].some((part) => takenBy(context, part))) report(each.arguments[0], 'channel')
          if (/^(?:on|once|addListener)$/.test(methodOn(each, 'ipcRenderer')) && each.arguments[1] && leaksEvent(each.arguments[1])) report(each.arguments[1], 'event')
        }
      },
    }
  },
}

const noErrorBox = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      box: "Don't show an error with dialog.showErrorBox: it blocks the main process, and an end-to-end test can't see or close it under xvfb. Throw a StartupFailure with a reason and a hint, which the failure window shows with the log (desktop:desktop-dev).",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (methodOn(node, 'dialog') === 'showErrorBox') context.report({ node, messageId: 'box' })
      },
    }
  },
}

const checkedExternalUrl = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      url: `Check the URL before shell.openExternal opens it: if (new URL(url).protocol !== "https:") throw new Error(…). The system runs whatever a file: or a custom scheme names (desktop:desktop-dev, ${CHECKLIST}#15-do-not-use-shellopenexternal-with-untrusted-content).`,
    },
  },
  create(context) {
    /** Whether [node] begins with an https: or mailto: URL written out here. */
    const isFixed = (node) => {
      const value = resolve(context, node)
      const text = value.type === 'TemplateLiteral' ? value.quasis[0].value.cooked : value.type === 'BinaryExpression' ? value.left.value : value.value
      return typeof text === 'string' && /^(?:https:\/\/[^/]+\/|mailto:)|^https:\/\/[^/]+$/.test(text)
    }
    return {
      CallExpression(node) {
        if (methodOn(node, 'shell') !== 'openExternal' || !node.arguments[0] || isFixed(node.arguments[0])) return
        const used = new Set([...within(context, node.arguments[0])].filter(({ type }) => type === 'Identifier').map(({ name }) => name))
        const functions = [...ancestors(node)].filter(isFunction)
        const checked = functions.some((fn) =>
          [...within(context, fn)].some((part) => {
            if (part.range[0] >= node.range[0]) return false
            // The scheme compared with, or a condition asking a function about the URL.
            if (part.type === 'Literal') return /^\^?https:/.test(part.regex?.pattern ?? part.value ?? '')
            const test = part.type === 'IfStatement' || part.type === 'ConditionalExpression' ? part.test : part.type === 'LogicalExpression' ? part.left : null
            return Boolean(test) && [...within(context, test)].some((call) => call.type === 'CallExpression' && call.arguments.some((argument) => argument.type === 'Identifier' && used.has(argument.name)))
          })
        )
        if (!checked) context.report({ node, messageId: 'url' })
      },
    }
  },
}

const fixturesTest = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      runner: "Import {{name}} from ./support/app.ts, not from @playwright/test: the support file's fixtures launch the app on folders of the test's own and remove them after it (desktop:desktop-e2e).",
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source.value !== '@playwright/test' || node.importKind === 'type') return
        for (const specifier of node.specifiers) {
          const name = specifier.type === 'ImportSpecifier' ? (specifier.imported.name ?? specifier.imported.value) : 'test'
          if (specifier.importKind !== 'type' && (name === 'test' || name === 'expect')) context.report({ node: specifier, messageId: 'runner', data: { name } })
        }
      },
    }
  },
}

/** The preset's rules, as an ESLint plugin. */
export const plugin = {
  meta: { name: 'skrymer-ai-desktop' },
  rules: {
    'hardened-window': hardenedWindow,
    'checked-sender': checkedSender,
    'narrow-bridge': narrowBridge,
    'no-error-box': noErrorBox,
    'checked-external-url': checkedExternalUrl,
    'fixtures-test': fixturesTest,
  },
}

/** The flat-config objects that hold the main process in [mainFiles], the preloads in [preloadFiles] and the specs in [specFiles] to the rules. */
export function shellRules({ mainFiles = DEFAULT_MAIN_FILES, preloadFiles = DEFAULT_PRELOAD_FILES, specFiles = DEFAULT_SPEC_FILES } = {}) {
  const plugins = { 'skrymer-ai-desktop': plugin }
  return [
    {
      name: 'skrymer-ai/desktop/shell-rules/main',
      files: mainFiles,
      ignores: UNIT_TESTS,
      plugins,
      rules: {
        'skrymer-ai-desktop/hardened-window': 'error',
        'skrymer-ai-desktop/checked-sender': 'error',
        'skrymer-ai-desktop/no-error-box': 'error',
        'skrymer-ai-desktop/checked-external-url': 'error',
      },
    },
    { name: 'skrymer-ai/desktop/shell-rules/preload', files: preloadFiles, ignores: UNIT_TESTS, plugins, rules: { 'skrymer-ai-desktop/narrow-bridge': 'error' } },
    { name: 'skrymer-ai/desktop/shell-rules/e2e', files: specFiles, plugins, rules: { 'skrymer-ai-desktop/fixtures-test': 'error' } },
  ]
}
