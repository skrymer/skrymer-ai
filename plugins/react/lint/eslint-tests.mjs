/**
 * The react pack's ESLint preset for tests: the rules of react:component-testing and core:tdd that
 * the finished test shows (ADR 0059). It is a plugin of its own rules, so it needs no package, and no
 * `no-restricted-syntax` of the project's replaces it.
 *
 *   import { testRules } from '<this file>'
 *   export default [...yourConfig, ...testRules()]
 *
 * A React root testing with Vitest and linting with ESLint gets this file as `eslint/test-rules.mjs`:
 * `/core:setup` copies it in and rewrites it to its release's, and its check reports a copy that
 * differs (ADR 0044). Change this file, not a project's copy.
 *
 * Options:
 *   files     the Vitest tests' globs
 *   e2eFiles  the Playwright specs' globs, which only the marker rule judges
 */

export const DEFAULT_FILES = ['**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']
export const DEFAULT_E2E_FILES = ['**/e2e/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}']

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])
const HOOKS = new Set(['beforeEach', 'beforeAll', 'afterEach', 'afterAll'])
/** What `it` and `test` chain and still declare a test: `it.only(…)`, `it.each(rows)(…)`; not `test.describe` or `test.step`. */
const TEST_MODIFIERS = new Set(['only', 'skip', 'each', 'for', 'concurrent', 'sequential', 'fails', 'fixme', 'skipIf', 'runIf', 'extend'])

const isFunction = (node) => FUNCTIONS.has(node?.type)

/** The name a call goes by: `act` for `act(…)` and `React.act(…)`. */
const calledName = ({ callee }) => (callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' && !callee.computed ? callee.property.name : null)

/** Whether [callee] declares a test: `it`, `test`, a modifier of either, or the call `each` returns. */
function declaresTest(callee) {
  if (callee.type === 'Identifier') return callee.name === 'it' || callee.name === 'test'
  if (callee.type === 'MemberExpression') return !callee.computed && TEST_MODIFIERS.has(callee.property.name) && declaresTest(callee.object)
  if (callee.type === 'CallExpression') return callee.callee.type === 'MemberExpression' && declaresTest(callee.callee)
  return callee.type === 'TaggedTemplateExpression' && callee.tag.type === 'MemberExpression' && declaresTest(callee.tag)
}

function* ancestors(node) {
  for (let at = node.parent; at; at = at.parent) yield at
}

/** The call [fn] is an argument of, or null. */
const callTaking = (fn) => (fn.parent?.type === 'CallExpression' && fn.parent.arguments.includes(fn) ? fn.parent : null)

/** Whether [node] calls `vi.<name>` for a name [names] matches. */
const isVi = (node, names) => node.callee.type === 'MemberExpression' && node.callee.object.name === 'vi' && names.test(calledName(node) ?? '')

/** Whether the file tests a component: JSX, or an import from Testing Library's React package. */
const testsComponent = (context) =>
  /\.[jt]sx$/.test(context.filename) || context.sourceCode.ast.body.some((node) => node.type === 'ImportDeclaration' && node.source.value === '@testing-library/react')

/** A number written out, `3` or `-1`. */
const isNumber = (node) => typeof node?.value === 'number' || (node?.type === 'UnaryExpression' && typeof node.argument.value === 'number')

const cellByHeader = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      position:
        "Don't read a table cell by its position: a reordered column breaks the test, and a value under the wrong header passes it. Find the cell under its named columnheader, through one helper in the test utilities: cellIn(row, 'Total') (react:component-testing).",
    },
  },
  create(context) {
    /** What [node] was set to, when it names a const, without an `await` or a type assertion around it. */
    const resolved = (node) => {
      if (node.type === 'AwaitExpression') return resolved(node.argument)
      if (/^TS(?:As|NonNull|Satisfies)Expression$/.test(node.type)) return resolved(node.expression)
      if (node.type !== 'Identifier') return node
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const definition = scope.set.get(node.name)?.defs[0]
        if (definition) return definition.type === 'Variable' && definition.parent.kind === 'const' && definition.node.id.type === 'Identifier' && definition.node.init ? resolved(definition.node.init) : node
      }
      return node
    }
    /** Whether [node] is a row's cells: Testing Library's by role, or a native row's `cells`. */
    const isCells = (node) => {
      const value = resolved(node)
      if (value.type === 'CallExpression') return /^(?:get|query|find)AllByRole$/.test(calledName(value) ?? '') && /^(?:grid)?cell$/.test(value.arguments[0]?.value ?? '')
      return value.type === 'MemberExpression' && !value.computed && value.property.name === 'cells' && testsComponent(context)
    }
    const report = (node) => context.report({ node, messageId: 'position' })
    return {
      MemberExpression(node) {
        if (node.computed && isNumber(node.property) && isCells(node.object)) report(node)
      },
      CallExpression(node) {
        if (node.callee.type === 'MemberExpression' && /^(?:slice|at|item)$/.test(calledName(node) ?? '') && isNumber(node.arguments[0]) && isCells(node.callee.object)) report(node)
      },
      VariableDeclarator(node) {
        if (node.id.type === 'ArrayPattern' && node.init && node.id.elements.some((element) => element?.type !== 'RestElement') && isCells(node.init)) report(node)
      },
    }
  },
}

const ADVANCES = /^(?:advanceTimers|runAllTimers|runOnlyPendingTimers)/

const timersInAct = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      act:
        'Advance fake timers inside act: act(() => vi.{{name}}(…)), awaited for an async one. Outside it React has not committed the update when the next line asserts, so a correct component fails and a "not yet" check passes whatever the code does (react:component-testing).',
    },
  },
  create(context) {
    if (!testsComponent(context)) return {}
    return {
      CallExpression(node) {
        if (!isVi(node, ADVANCES)) return
        for (const above of ancestors(node)) {
          if (above.type === 'CallExpression' && calledName(above) === 'act') return
          // user-event's own clock, and a clean-up nothing asserts after.
          if (above.type === 'Property' && above.key.name === 'advanceTimers') return
          if (above.type === 'CallExpression' && /^after(?:Each|All)$/.test(calledName(above) ?? '')) return
        }
        context.report({ node, messageId: 'act', data: { name: calledName(node) } })
      },
    }
  },
}

const WAITS = /^(?:find(?:All)?By\w+|waitFor|waitForElementToBeRemoved)$/
const USER_ACTIONS = /^(?:click|dblClick|tripleClick|hover|unhover|tab|keyboard|pointer|type|clear|selectOptions|deselectOptions|upload|copy|cut|paste)$/

/** Whether [node], a `vi.useFakeTimers` call, leaves the timers a wait needs running: they advance by themselves, or it fakes neither `setTimeout` nor `setInterval`. */
function leavesWaitsRunning(node) {
  const option = (name) => node.arguments[0]?.properties?.find((property) => property.key?.name === name)?.value
  const faked = option('toFake')?.elements?.map((element) => element?.value)
  return option('shouldAdvanceTime')?.value === true || Boolean(faked && !faked.includes('setTimeout') && !faked.includes('setInterval'))
}

const noWaitUnderFakeTimers = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      wait:
        "{{name}} waits on timers of its own, which the fake timers freeze, so it hangs until the test times out. Interact before faking the clock, or fire the one event with fireEvent inside act, then advance inside act and assert with getBy* or queryBy* (react:component-testing).",
    },
  },
  create(context) {
    if (!testsComponent(context)) return {}
    const events = []
    let userHasClock = false
    /** The test or hook callback [node] runs in, with the call that takes it; null outside both. */
    const home = (node) => {
      for (const above of ancestors(node)) {
        const call = isFunction(above) && callTaking(above)
        if (call && (declaresTest(call.callee) || HOOKS.has(calledName(call)))) return { fn: above, call, hook: declaresTest(call.callee) ? null : calledName(call) }
      }
      return null
    }
    /** The describe callback or file [node] is declared in. */
    const block = (node) => [...ancestors(node)].find((above) => isFunction(above) || above.type === 'Program')
    return {
      CallExpression(node) {
        const name = calledName(node)
        if (name === 'setup' && node.arguments[0]?.properties?.some((property) => property.key?.name === 'advanceTimers')) userHasClock = true
        const type = isVi(node, /^useFakeTimers$/)
          ? leavesWaitsRunning(node) ? 'real' : 'fake'
          : isVi(node, /^useRealTimers$/) ? 'real'
            : WAITS.test(name ?? '') ? 'wait'
              : USER_ACTIONS.test(name ?? '') && /^user(?:Event)?$/.test(node.callee.object?.name ?? '') ? 'user' : null
        if (type) events.push({ type, node, name, home: home(node) })
      },
      'Program:exit'() {
        const inHooks = events.filter(({ type, home }) => (type === 'fake' || type === 'real') && /^before/.test(home?.hook ?? ''))
        for (const wait of events) {
          if (!(wait.type === 'wait' || (wait.type === 'user' && !userHasClock)) || !wait.home || wait.home.hook) continue
          const around = [...ancestors(wait.home.call)]
          const before = [
            ...inHooks.filter(({ home }) => around.includes(block(home.call))),
            ...events.filter(({ type, node, home }) => (type === 'fake' || type === 'real') && home?.fn === wait.home.fn && node.range[0] < wait.node.range[0]),
          ]
          if (before.at(-1)?.type === 'fake') context.report({ node: wait.node, messageId: 'wait', data: { name: wait.name } })
        }
      },
    }
  },
}

const describedMarkers = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      bare: 'Say what this section does, in one line: `// {{marker}} an order with no delivery address`, not a bare `// {{marker}}` (core:tdd).',
      missing: 'Mark the parts of this test: it has no `// {{marker}} …` line. Each of Given, When and Then carries a one-line description of its section, and a test with nothing to arrange leaves out the Given (core:tdd).',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!declaresTest(node.callee)) return
        const body = node.arguments.find(isFunction)?.body
        if (body?.type !== 'BlockStatement' || !body.body.length) return
        const comments = context.sourceCode.getCommentsInside(body)
        const bare = comments.map((comment) => ({ comment, marker: /^\W*(Given|When|Then)\W*$/i.exec(comment.value)?.[1] })).filter(({ marker }) => marker)
        for (const { comment, marker } of bare) context.report({ loc: comment.loc, messageId: 'bare', data: { marker } })
        for (const marker of ['When', 'Then']) {
          const marked = comments.some(({ value }) => new RegExp(`\\b${marker}\\b`).test(value)) || bare.some((one) => one.marker.toLowerCase() === marker.toLowerCase())
          if (!marked) context.report({ node: node.callee, messageId: 'missing', data: { marker } })
        }
      },
    }
  },
}

/** The preset's rules, as an ESLint plugin. */
export const plugin = {
  meta: { name: 'skrymer-ai-tests' },
  rules: {
    'cell-by-header': cellByHeader,
    'timers-in-act': timersInAct,
    'no-wait-under-fake-timers': noWaitUnderFakeTimers,
    'described-markers': describedMarkers,
  },
}

/** The flat-config objects that hold the Vitest tests in [files] to every rule, and the Playwright specs in [e2eFiles] to the marker rule. */
export function testRules({ files = DEFAULT_FILES, e2eFiles = DEFAULT_E2E_FILES } = {}) {
  const plugins = { 'skrymer-ai-tests': plugin }
  const markers = { 'skrymer-ai-tests/described-markers': 'error' }
  return [
    {
      name: 'skrymer-ai/react/test-rules',
      files,
      ignores: e2eFiles,
      plugins,
      rules: {
        'skrymer-ai-tests/cell-by-header': 'error',
        'skrymer-ai-tests/timers-in-act': 'error',
        'skrymer-ai-tests/no-wait-under-fake-timers': 'error',
        ...markers,
      },
    },
    { name: 'skrymer-ai/react/test-rules/e2e', files: e2eFiles, plugins, rules: markers },
  ]
}
