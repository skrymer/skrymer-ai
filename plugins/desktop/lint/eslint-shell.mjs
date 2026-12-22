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

// Only the extensions the scaffold's config gives a parser: naming another would make ESLint lint, and fail to parse, files it skipped.
export const DEFAULT_MAIN_FILES = ['src/main/**/*.{js,ts}']
export const DEFAULT_PRELOAD_FILES = ['src/preload/**/*.{js,ts}']
export const DEFAULT_SPEC_FILES = ['e2e/**/*.{test,spec}.{js,ts}']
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

/** The names of every identifier in [node], such as a parameter's pattern or a condition. */
const namesIn = (context, node) => new Set([...within(context, node)].filter(({ type }) => type === 'Identifier').map(({ name }) => name))

/** Whether [node] holds an identifier [bound] names. */
const mentions = (context, node, bound) => [...namesIn(context, node)].some((name) => bound.has(name))

/** Whether [statement] ends the function it is in: it returns or throws, itself or as its block's last. */
function exits(statement) {
  if (statement?.type === 'BlockStatement') return exits(statement.body.at(-1))
  return statement?.type === 'ReturnStatement' || statement?.type === 'ThrowStatement'
}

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
        if (own && !writesItsOwn(context, own.value)) return
        context.report({ node: own ?? node, messageId: 'preferences' })
      },
      Property(node) {
        const name = keyOf(node)
        if (Object.hasOwn(WEAKENED, name) && node.value.type === 'Literal' && node.value.value === WEAKENED[name]) context.report({ node, messageId: 'weakened', data: { name, value: String(node.value.value) } })
      },
    }
  },
}

/** Whether [node], a window's webPreferences, is written out here, in any branch, or made by another function than the shared one. */
function writesItsOwn(context, node) {
  const value = resolve(context, node)
  if (value.type === 'ConditionalExpression') return writesItsOwn(context, value.consequent) || writesItsOwn(context, value.alternate)
  if (value.type === 'LogicalExpression') return writesItsOwn(context, value.left) || writesItsOwn(context, value.right)
  return value.type === 'ObjectExpression' || (value.type === 'CallExpression' && !names(value.callee, 'webPreferences'))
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
    /** Whether the condition [test] asks about the sender: a function given the event or a part of it, or a comparison with one. */
    const asks = (test, bound) =>
      [...within(context, test)].some(
        (node) => (node.type === 'BinaryExpression' || (node.type === 'CallExpression' && !/^from(?:WebContents|Id)$/.test(keyOf(node.callee) ?? ''))) && mentions(context, node, bound)
      )
    /** Whether [expression] is a call of a guard that throws by itself, `assertFromApp(event)`: never one known to answer true or false. */
    const guards = (expression, bound) => {
      const call = expression.type === 'AwaitExpression' ? expression.argument : expression
      if (call.type !== 'CallExpression' || !call.arguments.some((argument) => mentions(context, argument, bound))) return false
      const name = call.callee.type === 'MemberExpression' ? keyOf(call.callee) : call.callee.name
      if (!/from|sender|trusted|origin/i.test(name ?? '') || /^(?:fromApp|sentFrom|fromWebContents)$/.test(name)) return false
      const own = resolve(context, call.callee)
      return !isFunction(own) || [...within(context, own.body)].some(({ type }) => type === 'ThrowStatement')
    }
    const isGated = (expression, bound) =>
      guards(expression, bound) || (expression.type === 'ConditionalExpression' && asks(expression.test, bound)) || (expression.type === 'LogicalExpression' && asks(expression.left, bound))
    /** Whether [statements], a handler's, check the sender before anything else. */
    const checksFirst = (statements, bound) => {
      const [first, ...rest] = statements
      if (!first) return true
      if (first.type === 'TryStatement') return checksFirst(first.block.body, bound)
      // A name for a part of the event, `const { senderFrame } = event`, does nothing yet.
      if (first.type === 'VariableDeclaration' && first.declarations.every(({ init }) => init && mentions(context, init, bound) && ![...within(context, init)].some(({ type }) => /Call|New|Await/.test(type)))) {
        return rest.length > 0 && checksFirst(rest, new Set([...bound, ...first.declarations.flatMap(({ id }) => [...namesIn(context, id)])]))
      }
      if (first.type === 'IfStatement') return asks(first.test, bound) && (exits(first.consequent) || !rest.length)
      if (first.type === 'ExpressionStatement') return isGated(first.expression, bound)
      return first.type === 'ReturnStatement' && Boolean(first.argument) && isGated(first.argument, bound)
    }
    /** Whether [call] registers a handler, on ipcMain or on a window's own `webContents.ipc`. */
    const registers = (call) => {
      if (/^(?:handle|handleOnce|on|once)$/.test(methodOn(call, 'ipcMain') ?? '')) return true
      const owner = call.callee.type === 'MemberExpression' ? call.callee.object : null
      return /^(?:handle|handleOnce|on|once)$/.test(methodOn(call, 'ipc') ?? '') && owner.type === 'MemberExpression' && /contents$|frame$/i.test(owner.object.name ?? keyOf(owner.object) ?? '')
    }
    return {
      CallExpression(node) {
        if (node.callee.type !== 'MemberExpression' || !node.arguments[1] || !registers(node)) return
        const handler = resolve(context, node.arguments[1])
        if (!isFunction(handler)) return
        const event = handler.params[0]
        // A rest parameter's event has no name to follow.
        if (event?.type === 'RestElement') return
        const bound = event ? namesIn(context, event) : new Set()
        const checked = handler.body.type === 'BlockStatement' ? checksFirst(handler.body.body, bound) : isGated(handler.body, bound)
        if (!checked) context.report({ node: node.arguments[1], messageId: 'unchecked' })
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
    /** Whether [node] is ipcRenderer, by its name or a const's, or a method of it not called. */
    const isWhole = (node) => {
      const value = resolve(context, node)
      if (names(value, 'ipcRenderer')) return true
      if (value.type === 'MemberExpression') return names(resolve(context, value.object), 'ipcRenderer')
      return value.type === 'CallExpression' && value.callee.type === 'MemberExpression' && keyOf(value.callee) === 'bind' && isWhole(value.callee.object)
    }
    /** The method [call] calls on ipcRenderer, else null. */
    const ipcMethod = (call) => (call.callee.type === 'MemberExpression' && names(resolve(context, call.callee.object), 'ipcRenderer') ? keyOf(call.callee) : null)
    /** Whether the page calls the function [fn] itself: it isn't one handed to a call made here, such as a `map`'s or a listener. */
    const isPages = (fn) => isFunction(fn) && !(fn.parent.type === 'CallExpression' && fn.parent.arguments.includes(fn))
    /** Whether [node] holds a value the page gave: a parameter of a function it calls. */
    const holdsPages = (node) => [...within(context, node)].some((part) => isPages(takenBy(context, part)))
    /** Whether the function [fn] sends on a channel its parameter at [index] makes, itself or through a function of this file. */
    const sendsOn = (fn, index, seen = new Set()) => {
      const parameter = fn.params[index]
      if (!parameter || seen.has(fn)) return false
      const bound = namesIn(context, parameter)
      return [...within(context, fn.body)].some((call) => {
        if (call.type !== 'CallExpression') return false
        if (ipcMethod(call)) return Boolean(call.arguments[0]) && mentions(context, call.arguments[0], bound)
        const next = call.callee.type === 'Identifier' ? resolve(context, call.callee) : null
        return isFunction(next) && call.arguments.some((argument, at) => mentions(context, argument, bound) && sendsOn(next, at, new Set([...seen, fn])))
      })
    }
    /** Whether the [listener] passes the event, or its sender, on to a callback the page gave. */
    const leaksEvent = (listener) => {
      if (isPages(takenBy(context, listener))) return true
      const own = resolve(context, listener)
      if (!isFunction(own) || !own.params[0]) return false
      const event = own.params[0].type === 'RestElement' ? own.params[0].argument : own.params[0]
      if (event.type !== 'Identifier') return false
      const isEvent = (node) => {
        if (node.type !== 'Identifier' || node.name !== event.name) return false
        if (node.parent.type === 'MemberExpression' && node.parent.object === node) return keyOf(node.parent) === 'sender'
        return !(node.parent.type === 'Property' && node.parent.value !== node && !node.parent.shorthand) && !(node.parent.type === 'MemberExpression' && !node.parent.computed)
      }
      return [...within(context, own.body)].some((node) => {
        if (node.type !== 'CallExpression') return false
        const callee = node.callee.type === 'MemberExpression' && /^(?:call|apply)$/.test(keyOf(node.callee)) ? node.callee.object : node.callee
        return isPages(takenBy(context, callee)) && node.arguments.some((argument) => [...within(context, argument)].some(isEvent))
      })
    }
    return {
      CallExpression(node) {
        if (methodOn(node, 'contextBridge') !== 'exposeInMainWorld' || !node.arguments[1]) return
        const reported = new Set()
        const report = (at, messageId) => {
          if (!reported.has(at)) context.report({ node: at, messageId })
          reported.add(at)
        }
        if (isWhole(node.arguments[1])) return report(node.arguments[1], 'whole')
        for (const each of exposed(node.arguments[1])) {
          const handed = each.type === 'Property' ? each.value : each.type === 'SpreadElement' || each.type === 'ReturnStatement' ? each.argument : each.type === 'ArrowFunctionExpression' && each.body.type !== 'BlockStatement' ? each.body : null
          if (handed && isWhole(handed)) report(handed, 'whole')
          if (each.type !== 'CallExpression') continue
          const method = ipcMethod(each)
          if (method) {
            if (each.arguments[0] && holdsPages(each.arguments[0])) report(each.arguments[0], 'channel')
            if (/^(?:on|once|addListener)$/.test(method) && each.arguments[1] && leaksEvent(each.arguments[1])) report(each.arguments[1], 'event')
          } else if (each.callee.type === 'Identifier') {
            const helper = resolve(context, each.callee)
            const given = isFunction(helper) ? each.arguments.find((argument, at) => holdsPages(argument) && sendsOn(helper, at)) : null
            if (given) report(given, 'channel')
          }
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

/** The start of a URL whose scheme is safe to open. */
const FIXED = /^(?:https:\/\/|mailto:)/
/** The name of a function or a list that says which URLs may open. */
const CHECK = /allow|safe|trust|valid|permit|https|check|assert|external/i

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
      if (value.type === 'TemplateLiteral') return value.quasis[0].value.cooked ? FIXED.test(value.quasis[0].value.cooked) : Boolean(value.expressions[0]) && isFixed(value.expressions[0])
      if (value.type === 'BinaryExpression') return isFixed(value.left)
      return typeof value.value === 'string' && FIXED.test(value.value)
    }
    /** The names in [fn] that hold the URL [opened], or a part of it: what it is made from, and what is made from that. */
    const namesOfUrl = (fn, opened) => {
      const local = (node) => [...within(context, node)].filter((part) => part.type === 'Identifier' && variableOf(context, part)?.defs.some(({ type }) => type === 'Parameter' || type === 'Variable')).map(({ name }) => name)
      const made = [...within(context, fn)].flatMap((node) => (node.type === 'VariableDeclarator' && node.init ? [[node.id, node.init]] : node.type === 'AssignmentExpression' ? [[node.left, node.right]] : []))
      const held = new Set(local(opened))
      for (let size = -1; size !== held.size; ) {
        size = held.size
        for (const [to, from] of made) if (mentions(context, to, held) || local(from).some((name) => held.has(name))) for (const name of [...local(to), ...local(from)]) held.add(name)
      }
      return held
    }
    /** Whether the condition [test] judges the URL [held] names: its scheme, a pattern, an allowlist, or a function named for the check. */
    const judges = (test, held) =>
      [...within(context, test)].some((node) => {
        if (!/^(?:Binary|Call)Expression$/.test(node.type) || !mentions(context, node, held)) return false
        const parts = [...within(context, node)]
        const byScheme = parts.some((part) => (part.type === 'Identifier' && /^(?:protocol|origin|host|hostname)$/.test(part.name)) || (part.type === 'Literal' && /^\^?https:/.test(part.regex?.pattern ?? part.value ?? '')))
        if (node.type === 'BinaryExpression' || byScheme) return byScheme
        const { callee } = node
        return CHECK.test(callee.name ?? keyOf(callee) ?? '') || (callee.type === 'MemberExpression' && CHECK.test(callee.object.name ?? keyOf(callee.object) ?? ''))
      })
    return {
      CallExpression(node) {
        if (methodOn(node, 'shell') !== 'openExternal' || !node.arguments[0] || isFixed(node.arguments[0])) return
        const above = [...ancestors(node)]
        const functions = above.filter(isFunction)
        if (!functions.length) return
        const held = namesOfUrl(functions.at(-1), node.arguments[0])
        // Only a URL the function was handed is one to check here: a constant from another module, or what a function answers, isn't shown.
        const given = functions.some((fn) => fn.params.some((parameter) => mentions(context, parameter, held)))
        const checked = [...within(context, functions.at(-1))].some((part) => {
          if (part.range[0] >= node.range[0] && !above.includes(part)) return part === node.arguments[0] && part.type === 'CallExpression' && CHECK.test(part.callee.name ?? '')
          if (part.type === 'IfStatement') return judges(part.test, held) && (above.includes(part) || exits(part.consequent))
          if (part.type === 'ConditionalExpression') return above.includes(part) && judges(part.test, held)
          if (part.type === 'LogicalExpression') return above.includes(part) && judges(part.left, held)
          // assertHttps(url), which throws by itself, or a URL a schema parsed.
          const call = part.type === 'ExpressionStatement' ? part.expression : part.type === 'VariableDeclarator' ? part.init : null
          return call?.type === 'CallExpression' && call.arguments.some((argument) => mentions(context, argument, held)) && /^(?:assert|check|ensure|require|validate|parse)/i.test(call.callee.name ?? keyOf(call.callee) ?? '')
        })
        if (given && !checked) context.report({ node, messageId: 'url' })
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
