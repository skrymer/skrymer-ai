/**
 * The desktop pack's ESLint preset for the SPA a desktop app shows: the rules of desktop:desktop-dev
 * that the finished frontend shows (ADR 0059). It is a plugin of its own rules, so it needs no
 * package, and no `no-restricted-syntax` of the project's, the MSW preset's included, replaces it.
 *
 *   import { spaRules } from '<this file>'
 *   export default [...yourConfig, ...spaRules()]
 *
 * The frontend beside a desktop shell gets this file as `eslint/desktop-rules.mjs`, when it lints
 * with a flat ESLint config: `/core:setup` copies it in and rewrites it to its release's, and its
 * check reports a copy that differs (ADR 0044). Change this file, not a project's copy.
 *
 * Options:
 *   files  the SPA's own globs, its tests left out
 */

// Only the extensions the scaffold's config gives a parser: naming another would make ESLint lint, and fail to parse, files it skipped.
export const DEFAULT_FILES = ['src/**/*.{js,ts,tsx}']
const TESTS = ['**/*.{test,spec}.{js,mjs,ts,mts,jsx,tsx}']

/** The name of the property [node], a member, an object's property or an attribute, spells out, else null. */
const keyOf = (node) => {
  const key = node.type === 'MemberExpression' ? node.property : node.key
  return !node.computed && key?.type === 'Identifier' ? key.name : (key?.value ?? null)
}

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

/** What [node] was set to, when it names a const of this file, without a type assertion around it. */
function resolve(context, node) {
  if (/^TS(?:As|NonNull|Satisfies)Expression$/.test(node.type)) return resolve(context, node.expression)
  if (node.type !== 'Identifier') return node
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const definition = scope.set.get(node.name)?.defs[0]
    if (!definition) continue
    const isConst = definition.type === 'Variable' && definition.parent.kind === 'const' && definition.node.id.type === 'Identifier' && definition.node.init
    return isConst ? resolve(context, definition.node.init) : node
  }
  return node
}

const LOOPBACK = /^(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i
/** What sends a request to the URL it is given first. */
const REQUESTS = new Set(['fetch', '$fetch', 'ofetch', 'axios', 'ky', 'Request', 'WebSocket', 'EventSource'])

const relativeApi = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      absolute:
        "Call the backend by a relative URL, /api/…, never by its host and port: the built app's Content Security Policy blocks any other origin, and the port is the shell's to know. The app:// handler, and Vite's proxy in dev, forward /api and add the token (desktop:desktop-dev).",
    },
  },
  create(context) {
    const isUrl = (node) => {
      const value = resolve(context, node)
      return value.type === 'NewExpression' && value.callee.name === 'URL'
    }
    /** Whether the URL [node] builds starts at the loopback address. */
    const isLoopback = (node) => {
      const value = resolve(context, node)
      if (value.type === 'Literal') return typeof value.value === 'string' && LOOPBACK.test(value.value)
      if (value.type === 'TemplateLiteral') return value.quasis[0].value.cooked ? LOOPBACK.test(value.quasis[0].value.cooked) : Boolean(value.expressions[0]) && isLoopback(value.expressions[0])
      if (value.type === 'BinaryExpression') return isLoopback(value.left)
      if (value.type === 'LogicalExpression') return isLoopback(value.left) || isLoopback(value.right)
      // new URL(…).href, .origin or .toString()
      if (value.type === 'MemberExpression') return /^(?:href|origin)$/.test(keyOf(value)) && isUrl(value.object) && isLoopback(value.object)
      if (value.type === 'CallExpression') return value.callee.type === 'MemberExpression' && keyOf(value.callee) === 'toString' && isUrl(value.callee.object) && isLoopback(value.callee.object)
      if (value.type === 'NewExpression') return value.callee.name === 'URL' && value.arguments.some(isLoopback)
      return false
    }
    const request = (node) => {
      // fetch(…), window.fetch(…), axios.get(…): the client, by its own name or its method's object.
      const { callee } = node
      const client = callee.type === 'MemberExpression' ? [keyOf(callee), callee.object.name] : [callee.name]
      if (!node.arguments[0] || !client.some((name) => REQUESTS.has(name))) return
      const [target] = node.arguments
      const options = resolve(context, target)
      const url = options.type === 'ObjectExpression' ? options.properties.find((property) => property.type === 'Property' && keyOf(property) === 'url')?.value : target
      if (url && isLoopback(url)) context.report({ node: url, messageId: 'absolute' })
    }
    return {
      CallExpression: request,
      NewExpression: request,
      Property(node) {
        if (/^base_?ur[li]$/i.test(keyOf(node) ?? '') && isLoopback(node.value)) context.report({ node, messageId: 'absolute' })
      },
      AssignmentExpression(node) {
        if (node.left.type === 'MemberExpression' && /^base_?ur[li]$/i.test(keyOf(node.left) ?? '') && isLoopback(node.right)) context.report({ node, messageId: 'absolute' })
      },
    }
  },
}

const noCredentials = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      header:
        "Don't set an Authorization header in the SPA: the app:// handler, and Vite's proxy in dev, add the UI's token to every /api call, so the page never holds a credential an injected script could read. Call /api/… without one (desktop:desktop-dev).",
    },
  },
  create(context) {
    const isHeader = (node) => node?.type === 'Literal' && /^authorization$/i.test(node.value)
    /** Whether [node], an object, is a request's headers: the value of a `headers` property, or what a Headers is made from. */
    const isHeaders = (node) => (node.parent.type === 'Property' && keyOf(node.parent) === 'headers') || (node.parent.type === 'NewExpression' && node.parent.callee.name === 'Headers')
    return {
      Property(node) {
        if (node.parent.type !== 'ObjectExpression') return
        const name = String(keyOf(node) ?? '')
        // In lower case it may be a field of the app's own data anywhere but in headers.
        if (name === 'Authorization' || (/^authorization$/i.test(name) && isHeaders(node.parent))) context.report({ node, messageId: 'header' })
      },
      AssignmentExpression(node) {
        if (node.left.type !== 'MemberExpression') return
        const name = String(keyOf(node.left) ?? '')
        const onHeaders = /^(?:headers|common)$/.test(node.left.object.name ?? (node.left.object.type === 'MemberExpression' ? keyOf(node.left.object) : ''))
        if (name === 'Authorization' || (/^authorization$/i.test(name) && onHeaders)) context.report({ node, messageId: 'header' })
      },
      CallExpression(node) {
        const method = node.callee.type === 'MemberExpression' ? keyOf(node.callee) : null
        if (/^(?:set|append|setRequestHeader)$/.test(method ?? '') && node.arguments.length > 1 && isHeader(node.arguments[0])) context.report({ node, messageId: 'header' })
      },
    }
  },
}

const noStyleElement = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      element:
        "Don't render a <style> element: the built app's Content Security Policy blocks one without the page's nonce, though dev shows it. Set custom properties through the style prop on the element that uses them, a chart's --color-* on its container (desktop:desktop-dev).",
    },
  },
  create(context) {
    /** Whether the code [node] stands in hands an element a nonce. */
    const setsNonce = (node) => {
      const around = [...ancestors(node)].find(({ type }) => /Function/.test(type)) ?? context.sourceCode.ast
      return [...within(context, around)].some((each) => (each.type === 'MemberExpression' && keyOf(each) === 'nonce') || (each.type === 'Literal' && each.value === 'nonce') || (each.type === 'Property' && keyOf(each) === 'nonce'))
    }
    return {
      JSXOpeningElement(node) {
        if (node.name.name !== 'style' || node.attributes.some((attribute) => attribute.type === 'JSXSpreadAttribute' || attribute.name.name === 'nonce')) return
        context.report({ node, messageId: 'element' })
      },
      CallExpression(node) {
        const name = node.callee.type === 'MemberExpression' ? keyOf(node.callee) : node.callee.name
        if (name === 'createElement' && node.arguments[0]?.value === 'style' && !setsNonce(node)) context.report({ node, messageId: 'element' })
      },
    }
  },
}

/** Radix's components whose viewport renders a `<style>` element, with the nonce of its own prop alone, each under its package. */
const INJECTING = { Select: '@radix-ui/react-select', ScrollArea: '@radix-ui/react-scroll-area' }

/** What the JSX name [node] stands for, as the module it is imported from and the names read from it, or null. */
function imported(context, node) {
  if (node.type === 'JSXMemberExpression') {
    const object = imported(context, node.object)
    return object && { ...object, path: [...object.path, node.property.name] }
  }
  if (node.type !== 'JSXIdentifier') return null
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const definition = scope.set.get(node.name)?.defs[0]
    if (!definition) continue
    if (definition.type !== 'ImportBinding') return null
    const { node: specifier, parent } = definition
    const name = specifier.type === 'ImportSpecifier' ? [specifier.imported.name ?? specifier.imported.value] : []
    return { from: parent.source.value, path: name }
  }
  return null
}

const nonceToViewport = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      viewport:
        "Pass nonce={getNonce()}, from get-nonce, to {{component}}'s viewport: it renders a <style> element with the nonce of this prop alone, so without it the built app's Content Security Policy blocks the style, though dev shows it (desktop:desktop-dev).",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const element = imported(context, node.name)
        if (!element) return
        const path = element.path.join('.')
        const component = Object.keys(INJECTING).find((name) => (element.from === 'radix-ui' && path === `${name}.Viewport`) || (element.from === INJECTING[name] && (path === 'Viewport' || path === `${name}Viewport`)))
        if (!component || node.attributes.some((attribute) => attribute.type === 'JSXSpreadAttribute' || attribute.name.name === 'nonce')) return
        context.report({ node, messageId: 'viewport', data: { component } })
      },
    }
  },
}

const sonnerStylesheet = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      stylesheet:
        "Import 'sonner/dist/styles.css' beside sonner's Toaster: sonner injects its styles as it is imported and takes no nonce, so the built app's Content Security Policy blocks them and toasts show unstyled, though dev shows them styled (desktop:desktop-dev).",
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        const isToaster = node.source.value === 'sonner' && node.specifiers.some(({ imported: name }) => (name?.name ?? name?.value) === 'Toaster')
        const styled = context.sourceCode.ast.body.some(({ type, source }) => type === 'ImportDeclaration' && source.value === 'sonner/dist/styles.css')
        if (isToaster && !styled) context.report({ node, messageId: 'stylesheet' })
      },
    }
  },
}

/** The preset's rules, as an ESLint plugin. */
export const plugin = {
  meta: { name: 'skrymer-ai-desktop-spa' },
  rules: { 'relative-api': relativeApi, 'no-credentials': noCredentials, 'no-style-element': noStyleElement, 'nonce-to-viewport': nonceToViewport, 'sonner-stylesheet': sonnerStylesheet },
}

/** The flat-config object that holds the SPA's own code in [files] to every rule. */
export function spaRules({ files = DEFAULT_FILES } = {}) {
  return [
    {
      name: 'skrymer-ai/desktop/spa-rules',
      files,
      ignores: TESTS,
      plugins: { 'skrymer-ai-desktop-spa': plugin },
      rules: {
        'skrymer-ai-desktop-spa/relative-api': 'error',
        'skrymer-ai-desktop-spa/no-credentials': 'error',
        'skrymer-ai-desktop-spa/no-style-element': 'error',
        'skrymer-ai-desktop-spa/nonce-to-viewport': 'error',
        'skrymer-ai-desktop-spa/sonner-stylesheet': 'error',
      },
    },
  ]
}
