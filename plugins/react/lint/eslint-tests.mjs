/**
 * The react pack's ESLint preset for tests: the rules of react:component-testing, core:tdd and
 * web-e2e:e2e-testing that the finished test shows (ADR 0059). Its own rules are a plugin, so no
 * `no-restricted-syntax` of the project's replaces them. What an established plugin already checks
 * comes from that plugin, which the project installs and passes in: this file imports none, so a
 * project without one still lints, with that plugin's rules off.
 *
 *   import testingLibrary from 'eslint-plugin-testing-library'
 *   import vitest from '@vitest/eslint-plugin'
 *   import playwright from 'eslint-plugin-playwright'
 *   import { testRules } from '<this file>'
 *   export default [...yourConfig, ...testRules({ testingLibrary, vitest, playwright })]
 *
 * A React root testing with Vitest and linting with ESLint gets this file as `eslint/test-rules.mjs`:
 * `/core:setup` copies it in and rewrites it to its release's, and its check reports a copy that
 * differs (ADR 0044). Change this file, not a project's copy.
 *
 * Options:
 *   testingLibrary, vitest, playwright  the plugins above, each holding its rules below where given
 *   files     the Vitest tests' globs
 *   e2eFiles  the Playwright specs' globs, which the marker rule judges
 *   e2eSupport  the globs of everything under e2e/, which the seeding, data and worker rules judge
 *   providers  true where the project has one renderWithProviders: a test then renders through it alone
 *   clockAdvances  true where the Vitest config's `fakeTimers` or the setup file makes the fake clock
 *             advance by itself, so a wait under fake timers returns and isn't refused
 */

import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export const DEFAULT_FILES = ['**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']
export const DEFAULT_E2E_SUPPORT = ['**/e2e/**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']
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

/** What gives a function to declare tests with, and declares none itself: `test.extend(…)`, `it.each(rows)`. */
const TEST_MAKERS = new Set(['each', 'for', 'extend', 'skipIf', 'runIf'])

/** Whether [call] declares a test, and not a fixture, or Playwright's `test.skip(condition, reason)`. */
const isTest = (call) => declaresTest(call.callee) && !(call.callee.type === 'MemberExpression' && TEST_MAKERS.has(call.callee.property.name)) && !isFunction(call.arguments[0])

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

/** The variable [node], an identifier, names where it stands, or null. */
function variableOf(context, node) {
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) if (scope.set.has(node.name)) return scope.set.get(node.name)
  return null
}

/** [judge], a function of a context and a node that calls itself, answering [otherwise] for a node it is still judging, so code that names itself ends. */
function endingAt(otherwise, judge) {
  const open = new Set()
  return (context, node) => {
    if (open.has(node)) return otherwise
    open.add(node)
    try {
      return judge(context, node)
    } finally {
      open.delete(node)
    }
  }
}

/** Whether [node] stands inside [outer]. */
const within = (outer, node) => Boolean(outer) && outer.range[0] <= node.range[0] && node.range[1] <= outer.range[1]

/** What [node] was set to, when it names a const, without an `await` or a type assertion around it. */
function resolve(context, node) {
  if (node.type === 'AwaitExpression') return resolve(context, node.argument)
  if (/^TS(?:As|NonNull|Satisfies)Expression$/.test(node.type)) return resolve(context, node.expression)
  const definition = node.type === 'Identifier' && variableOf(context, node)?.defs[0]
  const isConst = definition && definition.type === 'Variable' && definition.parent.kind === 'const' && definition.node.id.type === 'Identifier' && definition.node.init
  return isConst && !within(definition.node.init, node) ? resolve(context, definition.node.init) : node
}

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
    const resolved = (node) => resolve(context, node)
    /** Whether [node] is Testing Library's list of every element of a role [roles] matches. One picked by name is no list by position. */
    const isAllByRole = (node, roles) =>
      node.type === 'CallExpression' && /^(?:get|query|find)AllByRole$/.test(calledName(node) ?? '') && roles.test(node.arguments[0]?.value ?? '') && !(node.arguments[1] && !(node.arguments[1].type === 'ObjectExpression' && node.arguments[1].properties.every((property) => property.key && property.key.name !== 'name')))
    /** Whether [node] is a table's row: found by its role, or named as one. Another object's `cells` is data. */
    const isRow = (node) => {
      const value = resolved(node)
      if (value.type === 'CallExpression') return /^(?:get|query|find)ByRole$/.test(calledName(value) ?? '') && value.arguments[0]?.value === 'row'
      if (value.type === 'MemberExpression' && value.computed) return isAllByRole(resolved(value.object), /^row$/) || value.object.property?.name === 'rows'
      return value.type === 'Identifier' && /row$/i.test(value.name)
    }
    /** Whether [node] is a row's cells: Testing Library's by role, or a native row's `cells`. */
    const isCells = (node) => {
      const value = resolved(node)
      return isAllByRole(value, /^(?:grid)?cell$/) || (value.type === 'MemberExpression' && !value.computed && value.property.name === 'cells' && testsComponent(context) && isRow(value.object))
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
    /** Whether React commits what [node] advances before the next assertion: in `act`, or in a helper only ever used there. */
    const committed = (node, seen = new Set()) => {
      for (const above of ancestors(node)) {
        if (above.type === 'CallExpression' && calledName(above) === 'act') return true
        // user-event's own clock, and a clean-up nothing asserts after.
        if (above.type === 'Property' && above.key.name === 'advanceTimers') return true
        if (above.type === 'CallExpression' && /^after(?:Each|All)$/.test(calledName(above) ?? '')) return true
        const named = above.type === 'FunctionDeclaration' ? above : isFunction(above) && above.parent.type === 'VariableDeclarator' ? above.parent : null
        if (!named || seen.has(named)) continue
        const uses = context.sourceCode.getDeclaredVariables(named).filter(({ name }) => name === named.id?.name).flatMap(({ references }) => references.filter(({ init }) => !init))
        return uses.length > 0 && uses.every(({ identifier }) => committed(identifier, new Set([...seen, named])))
      }
      return false
    }
    return {
      CallExpression(node) {
        if (isVi(node, ADVANCES) && !committed(node)) context.report({ node, messageId: 'act', data: { name: calledName(node) } })
      },
    }
  },
}

const WAITS = /^(?:find(?:All)?By\w+|waitFor|waitForElementToBeRemoved)$/
const USER_ACTIONS = /^(?:click|dblClick|tripleClick|hover|unhover|tab|keyboard|pointer|type|clear|selectOptions|deselectOptions|upload|copy|cut|paste)$/

/** A matcher of a mock's calls, which change no DOM. */
const ON_A_MOCK = /\.(?:toHaveBeen\w*Called\w*|toHaveReturned\w*|toHave(?:Last|Nth)Returned\w*|toHaveResolved\w*|toHave(?:Last|Nth)Resolved\w*|toBeCalled\w*)\(/

/**
 * What [node], a `vi.useFakeTimers` call, is known to freeze: `fake`, every wait; `interval`, only a
 * wait on what changes no DOM; or `real`, none. Waits run on when the clock advances by itself, or
 * when `setTimeout` stays real: they look again on each change of the DOM as well as on a
 * `setInterval`, and give up on a `setTimeout`. Options that can't be read here give `unknown`.
 */
function frozenBy(context, node) {
  if (!node.arguments.length) return 'fake'
  const options = resolve(context, node.arguments[0])
  if (options.type !== 'ObjectExpression' || options.properties.some(({ type }) => type !== 'Property')) return 'unknown'
  const option = (name) => options.properties.find((property) => property.key.name === name)?.value
  /** The names a list option holds, null when it isn't given, undefined when it can't be read. */
  const names = (name) => {
    const given = option(name)
    if (!given) return null
    const list = resolve(context, given)
    return list.type === 'ArrayExpression' && list.elements.every((element) => typeof element?.value === 'string') ? list.elements.map(({ value }) => value) : undefined
  }
  const [faked, kept] = [names('toFake'), names('toNotFake')]
  if (faked === undefined || kept === undefined) return 'unknown'
  const advances = option('shouldAdvanceTime')
  if (advances && advances.value !== false) return 'real'
  const isFaked = (timer) => (faked === null || faked.includes(timer)) && !kept?.includes(timer)
  return isFaked('setTimeout') ? 'fake' : isFaked('setInterval') ? 'interval' : 'real'
}

/**
 * What the fake timers freeze as each part of a test file runs. Give [note] every call; once the file
 * is read, [at] tells what `frozenBy` says of the clock where [node] runs, undefined where nothing set it.
 */
function clocksIn(context) {
  const clocks = []
  /** The test or hook callback [node] runs in, with the call that takes it; null outside both. */
  const home = (node) => {
    for (const above of ancestors(node)) {
      const call = isFunction(above) && callTaking(above)
      if (call && (isTest(call) || HOOKS.has(calledName(call)))) return { fn: above, call, hook: isTest(call) ? null : calledName(call) }
    }
    return null
  }
  /** The describe callback or file [node] is declared in. */
  const block = (node) => [...ancestors(node)].find((above) => isFunction(above) || above.type === 'Program')
  /** When a hook's [call] runs: `beforeAll` before `beforeEach`, an outer block's before a nested one's, then in source order. */
  const turn = (call) => [calledName(call) === 'beforeAll' ? 0 : 1, [...ancestors(call)].length, call.range[0]]
  const inTurn = (one, other) => {
    const [a, b] = [turn(one), turn(other)]
    const at = a.findIndex((part, index) => part !== b[index])
    return at < 0 ? 0 : a[at] - b[at]
  }
  /** Where [node] takes effect: itself, or, in a helper of the file, each place the helper is called or handed to a hook. */
  const placesOf = (node, seen = new Set()) => {
    const fn = [...ancestors(node)].find(isFunction)
    const named = fn?.type === 'FunctionDeclaration' ? fn : fn?.parent.type === 'VariableDeclarator' ? fn.parent : null
    if (!named) return [node]
    if (seen.has(named)) return []
    const uses = context.sourceCode.getDeclaredVariables(named).filter(({ name }) => name === named.id?.name).flatMap(({ references }) => references.filter(({ init }) => !init))
    return uses
      .map(({ identifier }) => identifier)
      .filter(({ parent }) => parent.type === 'CallExpression')
      .flatMap((use) => placesOf(use, new Set([...seen, named])))
  }
  /** The hook that takes the helper [node] names by its name alone, as `beforeEach(stopClock)`. */
  const handedTo = (node) => (node.parent.type === 'CallExpression' && node.parent.arguments.includes(node) && HOOKS.has(calledName(node.parent)) ? { fn: node, call: node.parent, hook: calledName(node.parent) } : null)
  let placed = null
  /** Every clock where it takes effect, in the file's order; one helper's own keep the order they run in. */
  const inPlace = () => (placed ??= clocks.flatMap(({ type, node }) => placesOf(node).map((place) => ({ type, node: place, home: handedTo(place) ?? home(place) }))).sort((one, other) => one.node.range[0] - other.node.range[0]))
  return {
    home,
    note(node) {
      const type = isVi(node, /^useFakeTimers$/) ? frozenBy(context, node) : isVi(node, /^useRealTimers$/) ? 'real' : null
      if (type) clocks.push({ type, node })
    },
    /** Read once the file is, as a helper may be declared after its use. */
    at(node) {
      const { call, fn, hook } = home(node)
      const around = [...ancestors(call)]
      // In the order it runs: as the file is collected, in the hooks, in the same callback.
      return [
        ...inPlace().filter((clock) => !clock.home && around.includes(block(clock.node))),
        ...inPlace()
          .filter((clock) => /^before/.test(clock.home?.hook ?? '') && clock.home.fn !== fn && around.includes(block(clock.home.call)) && (!hook || inTurn(clock.home.call, call) < 0))
          .sort((one, other) => inTurn(one.home.call, other.home.call)),
        ...inPlace().filter((clock) => clock.home?.fn === fn && clock.node.range[0] < node.range[0]),
      ].at(-1)?.type
    },
    /** Whether [node] may run on a frozen clock. A helper runs where it is called, so any fake clock in the file counts for one. */
    mayFreeze(node) {
      const above = [...ancestors(node)].find(isFunction)
      const inHelper = !this.home(node) || (above !== this.home(node).fn && !callTaking(above))
      return inHelper ? clocks.some(({ type }) => type !== 'real') : ['fake', 'unknown'].includes(this.at(node))
    },
  }
}

const noWaitUnderFakeTimers = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      wait:
        "{{name}} waits on timers of its own, which the fake timers freeze, so it hangs until the test times out. Interact before faking the clock, or fire the one event with fireEvent, then advance inside act and assert with getBy* or queryBy*. Where the project's fake clock advances by itself, pass clockAdvances: true to testRules (react:component-testing).",
      mock:
        "waitFor looks again on a setInterval, which the fake timers freeze, or when the DOM changes, and a mock's call changes no DOM: it can time out though the mock was called. Leave setInterval real, or wait for what the user sees, then assert the call (react:component-testing).",
    },
  },
  create(context) {
    if (!testsComponent(context)) return {}
    const clocks = clocksIn(context)
    const waits = []
    return {
      CallExpression(node) {
        clocks.note(node)
        const name = calledName(node) ?? ''
        // Vitest's own vi.waitFor advances the fake clock on each poll.
        const waiting = WAITS.test(name) ? node.callee.object?.name !== 'vi' : USER_ACTIONS.test(name) && /^user(?:Event)?$/.test(node.callee.object?.name ?? '')
        if (waiting) waits.push({ node, name })
      },
      'Program:exit'() {
        for (const { node, name } of waits) {
          const home = clocks.home(node)
          if (!home || /^after/.test(home.hook ?? '')) continue
          const clock = clocks.at(node)
          if (clock === 'fake') context.report({ node, messageId: 'wait', data: { name } })
          if (clock === 'interval' && name === 'waitFor' && ON_A_MOCK.test(context.sourceCode.getText(node.arguments[0]))) context.report({ node, messageId: 'mock' })
        }
      },
    }
  },
}

/** The events of `fireEvent` a user causes with an action of user-event's. One it can't cause, such as a scroll, a submit or a drag, stays fireEvent's. */
const USER_EVENTS = /^(?:click|dblClick|change|input|keyDown|keyPress|keyUp|mouseEnter|mouseLeave|mouseOver|mouseOut|paste)$/

const userEventFirst = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      fire:
        "Drive this with user-event, not fireEvent.{{name}}: one dispatched event skips the focus, the key presses and the checks a browser makes, so a disabled or covered control still reacts. const user = userEvent.setup(), then await user.click(…). fireEvent is for a test on fake timers, where user-event hangs, and for a slider, found by getByRole('slider'), or a colour input, which user-event can't set (react:component-testing).",
    },
  },
  create(context) {
    const clocks = clocksIn(context)
    const fired = []
    return {
      CallExpression(node) {
        clocks.note(node)
        const { callee } = node
        if (callee.type !== 'MemberExpression' || callee.object.name !== 'fireEvent' || !USER_EVENTS.test(calledName(node) ?? '')) return
        const [target, init] = node.arguments.map((argument) => context.sourceCode.getText(resolve(context, argument)))
        if (!/slider/i.test(target ?? '') && !/["']#[0-9a-f]{6}["']/i.test(init ?? '')) fired.push(node)
      },
      'Program:exit'() {
        for (const node of fired) {
          if (!clocks.mayFreeze(node)) context.report({ node, messageId: 'fire', data: { name: calledName(node) } })
        }
      },
    }
  },
}

/** What runs a callback as part of the test around it. */
const RUNS_WITHIN = new Set(['act', 'step', 'waitFor'])

const LOOPS = /^(?:While|DoWhile|For|ForIn|ForOf)Statement$/

const noSleep = {
  meta: {
    type: 'problem',
    // helpers: true judges every function of the file, for support code a test calls.
    schema: [{ type: 'object', properties: { helpers: { type: 'boolean' } }, additionalProperties: false }],
    messages: {
      sleep:
        "Don't sleep in a test: too short a wait flakes on a slow machine, and too long a one slows every run. Wait for what the user sees (findBy* or waitFor; in Playwright a web-first assertion), or fake the clock and advance it (core:tdd).",
    },
  },
  create(context) {
    /** What the only statement of [fn] returns or runs, or null. */
    const only = (fn) => (fn.body.type !== 'BlockStatement' ? fn.body : fn.body.body.length === 1 ? (fn.body.body[0].argument ?? fn.body.body[0].expression ?? null) : null)
    /** The function [callee] names in this file, or null. */
    const declared = (callee) => {
      const definition = callee.type === 'Identifier' && variableOf(context, callee)?.defs[0]
      const fn = definition && (definition.type === 'FunctionName' ? definition.node : definition.type === 'Variable' ? definition.node.init : null)
      return isFunction(fn) ? fn : null
    }
    /** Whether [delay] is some time: not left out, nor a written 0. */
    const waits = (delay) => delay !== undefined && delay.value !== 0
    /** Whether [node] is a promise that a timer alone settles, after more than no time. In a helper called with [args], its own parameters stand for them. */
    const isSleep = (node, { params, args } = {}) => {
      if (node?.type === 'AwaitExpression') return isSleep(node.argument, { params, args })
      if (node?.type === 'NewExpression') {
        const timer = node.callee.name === 'Promise' && isFunction(node.arguments[0]) && only(node.arguments[0])
        if (timer?.type !== 'CallExpression' || calledName(timer) !== 'setTimeout') return false
        const delay = timer.arguments[1]
        const at = params?.findIndex((param) => delay?.type === 'Identifier' && (param.left ?? param).name === delay.name) ?? -1
        return waits(at < 0 ? delay : (args[at] ?? params[at].right))
      }
      if (node?.type !== 'CallExpression' || node.callee.type !== 'Identifier') return false
      const imported = variableOf(context, node.callee)?.defs[0]
      if (imported?.type === 'ImportBinding') {
        const name = imported.node.imported?.name ?? node.callee.name
        const sleeps = /^(?:node:)?timers\/promises$/.test(imported.parent.source.value) ? name === 'setTimeout' : /^(?:sleep|delay)$/.test(name)
        return sleeps && waits(node.arguments[0])
      }
      const fn = !params && declared(node.callee)
      return Boolean(fn) && isSleep(only(fn), { params: fn.params, args: node.arguments })
    }
    const { helpers = false } = context.options[0] ?? {}
    /** Whether [node] runs as a step of a test or a hook, and not in what one hands on, such as a mock's slow answer. With [helpers], so does a function no call takes, but for a poll's pause. */
    const inTest = (node) => {
      let looped = false
      for (const above of ancestors(node)) {
        if (LOOPS.test(above.type)) looped = true
        if (!isFunction(above)) continue
        const call = callTaking(above)
        if (!call) return helpers && !looped
        if (isTest(call) || HOOKS.has(calledName(call))) return true
        if (!RUNS_WITHIN.has(calledName(call))) return false
      }
      return false
    }
    return {
      AwaitExpression(node) {
        if (isSleep(node.argument) && inTest(node)) context.report({ node, messageId: 'sleep' })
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
        if (!isTest(node)) return
        const body = node.arguments.find(isFunction)?.body
        if (body?.type !== 'BlockStatement' || !body.body.length) return
        const comments = context.sourceCode.getCommentsInside(body)
        const bare = comments.map((comment) => ({ comment, marker: /^\W*(Given|When|Then)(?:\W+(?:and\W+)?(?:Given|When|Then))*\W*$/i.exec(comment.value)?.[1] })).filter(({ marker }) => marker)
        for (const { comment, marker } of bare) context.report({ loc: comment.loc, messageId: 'bare', data: { marker } })
        for (const marker of ['When', 'Then']) {
          const marked = comments.some(({ value }) => new RegExp(`\\b${marker}\\b`).test(value)) || bare.some((one) => one.marker.toLowerCase() === marker.toLowerCase())
          if (!marked) context.report({ node: node.callee, messageId: 'missing', data: { marker } })
        }
      },
    }
  },
}

const besideItsComponent = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      apart: "Put this test beside what it tests: {{name}} is in another folder, and a test next to its component is found and moved with it. Move it to that folder (react:component-testing).",
    },
  },
  create(context) {
    const [, tested] = /^(.+)\.(?:test|spec)\.[jt]sx$/.exec(basename(context.filename)) ?? []
    const beside = (path) => ['tsx', 'ts', 'jsx', 'js'].some((extension) => existsSync(join(dirname(context.filename), `${path}.${extension}`)))
    if (!tested || beside(tested) || beside(`${tested}/index`)) return {}
    /** Whether [name] is the component the test is named for: `OrderTable` for OrderTable.test.tsx or order-table.test.tsx. */
    const isTested = (name) => /^[A-Z]/.test(name ?? '') && name.toLowerCase() === tested.replaceAll('-', '').toLowerCase()
    return {
      ImportDeclaration(node) {
        const source = String(node.source.value)
        const elsewhere = /^(?:\.{1,2}|[@~#]?)\//.test(source) && dirname(source) !== '.' && basename(source).replace(/\.[jt]sx?$/, '') === tested
        const component = node.importKind !== 'type' && node.specifiers.some(({ local, importKind }) => importKind !== 'type' && isTested(local.name))
        if (elsewhere && component) context.report({ node, messageId: 'apart', data: { name: source } })
      },
    }
  },
}

const rendersWithProviders = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      render: "Render through the project's renderWithProviders, not Testing Library's render: the component then gets the providers the app gives it, and a cache of its own (react:component-testing).",
    },
  },
  create(context) {
    return {
      ImportSpecifier(node) {
        if (node.parent.source.value === '@testing-library/react' && node.imported.name === 'render') context.report({ node, messageId: 'render' })
      },
    }
  },
}

/** The SQL and ORM clients a spec could write to the database with. */
const DATABASE_CLIENTS = /^(?:pg|postgres|mysql2?|mariadb|sqlite3?|better-sqlite3|libsql|mongodb|mongoose|knex|kysely|mssql|pg-promise|oracledb|typeorm|sequelize|drizzle-orm|prisma|node:sqlite|bun:sqlite|@prisma\/client|@libsql\/client|@neondatabase\/serverless|@vercel\/postgres|@electric-sql\/pglite|@mikro-orm\/[^/]+)(?:\/|$)/

const seedsThroughTheApi = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      client: "Don't reach the database from a spec: rows written behind the API skip its rules, and the spec breaks with the schema. Seed through the public API with the request fixture, or test it at the backend layer when the API can't reach it (web-e2e:e2e-testing).",
      endpoint: "Don't seed through a test-only endpoint: it ships, or the spec tests an app nobody runs. Seed through the public API with the request fixture (web-e2e:e2e-testing).",
    },
  },
  create(context) {
    const module = (node, source) => {
      if (typeof source?.value === 'string' && DATABASE_CLIENTS.test(source.value)) context.report({ node, messageId: 'client' })
    }
    /** An import or re-export of values: of types alone it reaches nothing, and Prisma's package also holds the schema's enums. */
    const imported = (node) => {
      const kinds = [node.importKind ?? node.exportKind, ...(node.specifiers ?? []).map((specifier) => specifier.importKind ?? specifier.exportKind)]
      if (kinds[0] === 'type' || (kinds.length > 1 && kinds.slice(1).every((kind) => kind === 'type'))) return
      const enums = node.source?.value === '@prisma/client' && node.specifiers.length && node.specifiers.every(({ type, imported }) => type === 'ImportSpecifier' && imported.name !== 'PrismaClient')
      if (!enums) module(node, node.source)
    }
    const url = (node, text) => {
      if (/^(?:https?:\/\/[^/]+|\$)?\/?api\/test(?:\/|$)/.test(text)) context.report({ node, messageId: 'endpoint' })
    }
    return {
      ImportDeclaration: imported,
      ExportNamedDeclaration: imported,
      ImportExpression: (node) => module(node, node.source),
      CallExpression: (node) => node.callee.name === 'require' && module(node, node.arguments[0]),
      Literal: (node) => typeof node.value === 'string' && url(node, node.value),
      // Each expression reads as a $, so an origin built from one still counts as an origin.
      TemplateLiteral: (node) => url(node, node.quasis.map(({ value }) => value.raw).join('$')),
    }
  },
}

const parallelIndex = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      worker: "Key what a worker owns by parallelIndex, not workerIndex: a worker restarted after a failure keeps its parallelIndex and gets a new workerIndex, so its owner's data would be left behind. The environment has it as TEST_PARALLEL_INDEX (web-e2e:e2e-testing).",
    },
  },
  create(context) {
    /** Whether [node], a read of the index, may key data: not added to a number, as for a port, nor noted in the report's annotations. */
    const keysData = (node) =>
      !(node.parent.type === 'BinaryExpression' && [node.parent.left, node.parent.right].some((side) => typeof side.value === 'number')) &&
      ![...ancestors(node)].some((above) => above.type === 'CallExpression' && above.callee.object?.property?.name === 'annotations')
    const report = (node) => context.report({ node, messageId: 'worker' })
    return {
      MemberExpression(node) {
        const name = node.computed ? node.property.value : node.property.name
        if ((name === 'workerIndex' || name === 'TEST_WORKER_INDEX') && keysData(node)) report(node.property)
      },
      VariableDeclarator(node) {
        for (const property of node.id.type === 'ObjectPattern' ? node.id.properties : []) {
          if (property.key?.name !== 'workerIndex') continue
          const variable = context.sourceCode.getDeclaredVariables(node).find(({ identifiers }) => identifiers.includes(property.value))
          if (variable?.references.some(({ identifier, init }) => !init && keysData(identifier))) report(property.key)
        }
      },
    }
  },
}

/** The packages whose values are made up on each run. */
const RANDOM_PACKAGES = /^(?:faker|@faker-js\/faker|@ngneat\/falso|chance|casual|uuid|nanoid|ulid|ulidx|cuid|@paralleldrive\/cuid2|short-uuid)(?:\/|$)/
/** What `uuid` exports that gives the same answer each time. */
const STEADY_UUID = new Set(['v3', 'v5', 'validate', 'version', 'parse', 'stringify', 'NIL', 'MAX'])
/** What Node's and the browser's `crypto` make up. */
const RANDOM_CRYPTO = new Set(['randomUUID', 'randomBytes', 'randomInt', 'getRandomValues'])
const RANDOM_MATH = new Set(['random'])

/** What [node] is without an `await` or a type assertion around it. */
const bare = (node) => (node?.type === 'AwaitExpression' ? bare(node.argument) : /^TS(?:As|NonNull|Satisfies)Expression$/.test(node?.type) ? bare(node.expression) : node)

/** The module [node] loads, by `require` or `import()`, or null. */
function moduleLoaded(node) {
  const at = bare(node)
  const source = at?.type === 'ImportExpression' ? at.source : at?.type === 'CallExpression' && at.callee.name === 'require' ? at.arguments[0] : null
  return typeof source?.value === 'string' ? source.value : null
}

/** What [node], an object, makes up by name: `crypto`'s functions, however it was imported, `Math`'s, or none. */
const randomNames = endingAt(null, (context, node) => {
  const at = bare(node)
  const isCrypto = (source) => /^(?:node:)?crypto$/.test(source ?? '')
  if (isCrypto(moduleLoaded(at)) || (at.type === 'MemberExpression' && /^(?:web)?crypto$/i.test(at.property.name ?? ''))) return RANDOM_CRYPTO
  if (at.type !== 'Identifier') return null
  const definition = variableOf(context, at)?.defs[0]
  if (!definition) return at.name === 'crypto' ? RANDOM_CRYPTO : at.name === 'Math' ? RANDOM_MATH : null
  if (definition.type === 'ImportBinding') return isCrypto(definition.parent.source.value) && (definition.node.type !== 'ImportSpecifier' || definition.node.imported.name === 'webcrypto') ? RANDOM_CRYPTO : null
  return definition.type === 'Variable' && definition.node.id.type === 'Identifier' && definition.node.init ? randomNames(context, definition.node.init) : null
})

/** The value [node] stands for: a const's, or a `let`'s that is set once. */
function valueOf(context, node) {
  const at = resolve(context, node)
  const variable = at.type === 'Identifier' ? variableOf(context, at) : null
  const definition = variable?.defs[0]
  const isSetOnce = !within(definition?.node.init, at) && definition?.type === 'Variable' && definition.node.id.type === 'Identifier' && definition.node.init && variable.references.filter((reference) => reference.isWrite()).length === 1
  return isSetOnce ? valueOf(context, definition.node.init) : at
}

/** Whether [node] names a date whose hours are set after it is made, which leaves it a day or a chosen time. */
const hasHoursSet = (context, node) =>
  node.type === 'Identifier' && Boolean(variableOf(context, node)?.references.some(({ identifier }) => /^set(?:UTC)?Hours$/.test(identifier.parent.property?.name ?? '')))

/** The methods through which a clock's reading stays as fine as it was; `getFullYear` or `toLocaleDateString` leaves a day at most. */
const KEEPS_THE_TIME = new Set(['toISOString', 'toJSON', 'toString', 'getTime', 'valueOf', 'getMilliseconds', 'toFixed', 'slice', 'substring', 'substr', 'split', 'at', 'replace', 'replaceAll', 'padStart', 'padEnd'])
const GIVES_A_NUMBER = new Set(['getTime', 'valueOf', 'getMilliseconds'])
const ISO_MINUTE = 'yyyy-mm-ddThh:mm'.length

/**
 * The reading of the clock [node]'s value carries to the second or finer, as where it is made and
 * whether it is a number by now, or null: a duration, a day or a time relative to now is no key.
 */
const clockReading = endingAt(null, (context, node) => {
  if (hasHoursSet(context, node)) return null
  const at = valueOf(context, node)
  const readingIn = (nodes, isNumber) => {
    const reading = nodes.map((each) => clockReading(context, each)).find(Boolean)
    return reading ? { ...reading, isNumber: isNumber ?? reading.isNumber } : null
  }
  if (at.type === 'NewExpression' && at.callee.name === 'Date') {
    if (!at.arguments.length) return { node: at, isNumber: false }
    return valueOf(context, at.arguments[0]).type === 'BinaryExpression' ? null : readingIn(at.arguments.slice(0, 1), false)
  }
  if (at.type === 'UnaryExpression') return readingIn([at.argument], true)
  if (at.type === 'LogicalExpression') return readingIn([at.left, at.right])
  if (at.type === 'ConditionalExpression') return readingIn([at.consequent, at.alternate])
  if (at.type === 'BinaryExpression') return /^(?:[+*/%]|\*\*)$/.test(at.operator) ? readingIn([at.left, at.right]) : null
  if (at.type === 'MemberExpression') return at.computed ? readingIn([at.object]) : null
  if (at.type !== 'CallExpression') return null
  const { callee } = at
  if (callee.type === 'Identifier') {
    if (callee.name === 'Date') return { node: at, isNumber: false }
    if (callee.name === 'String' || callee.name === 'Number') return readingIn(at.arguments, callee.name === 'Number')
    // A helper of one expression, such as `const stamp = () => Date.now()`.
    const helper = valueOf(context, callee)
    return helper.type === 'ArrowFunctionExpression' && helper.body.type !== 'BlockStatement' ? readingIn([helper.body]) : null
  }
  if (callee.type !== 'MemberExpression') return null
  const name = calledName(at)
  if ((callee.object.name === 'Date' || callee.object.name === 'performance') && name === 'now') return { node: at, isNumber: true }
  if (callee.object.name === 'Math') return readingIn(at.arguments)
  // With options, toLocaleString gives what they ask for, such as the month's name.
  if (name === 'toLocaleString' ? at.arguments.length > 1 : !KEEPS_THE_TIME.has(name)) return null
  const [from, to] = at.arguments
  const isIso = /\.to(?:ISOString|JSON)\(/.test(context.sourceCode.getText(valueOf(context, callee.object)))
  if (isIso && ((/^(?:slice|substring|substr)$/.test(name) && from?.value === 0 && to?.value <= ISO_MINUTE) || (name === 'split' && from?.value === 'T'))) return null
  return readingIn([callee.object], GIVES_A_NUMBER.has(name))
})

/** Whether [node] is a string being put together, not a sum. */
const isText = endingAt(false, (context, node) => {
  const at = valueOf(context, node)
  return at.type === 'TemplateLiteral' || typeof at.value === 'string' || (at.type === 'BinaryExpression' && at.operator === '+' && (isText(context, at.left) || isText(context, at.right)))
})

/** The calls that write a file or note something in the report. */
const REPORTS = /^(?:attach|outputPath|step|screenshot|pdf|saveAs|storageState|routeFromHAR|newContext|stop|writeFile(?:Sync)?|mkdir(?:Sync)?)$/
/** The calls that hand on what they are given: a conversion, a path put together or a locator. */
const HANDS_ON = /^(?:String|Number|join|resolve|concat|floor|round|ceil|trunc|abs|locator|filter|getBy\w+)$/

/**
 * Whether the value [node] ends up in what a person reads of the run, or names a file of it, and so
 * is no test data. The nearest call that takes it says so; a const is judged by each of its uses.
 */
const isReport = endingAt(false, (context, node) => {
  let from = node
  for (const above of ancestors(node)) {
    if (isFunction(above)) return false
    if (above.type === 'ThrowStatement' || (above.type === 'NewExpression' && /Error$/.test(above.callee.name ?? ''))) return true
    if (above.type === 'VariableDeclarator' && above.id.type === 'Identifier') {
      const uses = context.sourceCode.getDeclaredVariables(above)[0].references.filter(({ init }) => !init)
      return uses.length > 0 && uses.every(({ identifier }) => isReport(context, identifier))
    }
    if (above.type === 'CallExpression' && above.callee !== from) {
      const name = calledName(above) ?? ''
      let root = above.callee
      let notes = false
      while (root.type === 'MemberExpression' || root.type === 'CallExpression') {
        notes ||= root.type === 'MemberExpression' && root.property.name === 'annotations'
        root = root.object ?? root.callee
      }
      if (notes || root.name === 'console' || root.name === 'expect' || REPORTS.test(name)) return true
      if (!HANDS_ON.test(name)) return false
    }
    from = above
  }
  return false
})

const steadyData = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      random: "Don't make test data up at random: a failure can't be run again on the same data, nor its trace compared with the next run's. Key a row by testInfo.testId, testInfo.retry and a counter, which no other test shares, and write every other value out. On a database that keeps its rows between runs, add a run id from the environment, which a rerun can repeat (web-e2e:e2e-testing).",
      clock: "Don't key test data by the clock: it differs on every run, so a failure can't be run again on the same data, and two workers can read the same millisecond. Key a row by testInfo.testId, testInfo.retry and a counter. On a database that keeps its rows between runs, add a run id from the environment, which a rerun can repeat (web-e2e:e2e-testing).",
    },
  },
  create(context) {
    const reported = new Set()
    const report = (node, messageId) => {
      if (!reported.has(node)) context.report({ node, messageId })
      reported.add(node)
    }
    const random = (node) => isReport(context, node) || report(node, 'random')
    const usesOf = (declaration, name) => context.sourceCode.getDeclaredVariables(declaration).find((variable) => variable.name === name)?.references.filter(({ init }) => !init) ?? []
    const isSteadyUse = ({ identifier }) => identifier.parent.type === 'MemberExpression' && STEADY_UUID.has(identifier.parent.property.name)

    /** Whether every name [declaration] takes from uuid, by a pattern or an object read by member, is a steady one. */
    const takesSteady = (declaration, target) =>
      target.type === 'ObjectPattern' ? target.properties.every(({ key }) => STEADY_UUID.has(key?.name)) : usesOf(declaration, target.name).every(isSteadyUse)

    const imported = (node) => {
      const source = node.source?.value
      const specifiers = node.specifiers ?? []
      const taken = specifiers.filter(({ importKind, exportKind }) => importKind !== 'type' && exportKind !== 'type')
      if (typeof source !== 'string' || node.importKind === 'type' || node.exportKind === 'type' || (specifiers.length && !taken.length)) return
      if (RANDOM_PACKAGES.test(source)) {
        const isSteady = ({ type, imported: name, local }) => (type === 'ImportNamespaceSpecifier' ? usesOf(node, local.name).every(isSteadyUse) : STEADY_UUID.has((name ?? local).name))
        if (!(source === 'uuid' && taken.length && taken.every(isSteady))) report(node, 'random')
      } else if (/^(?:node:)?crypto$/.test(source)) {
        for (const { type, imported: name, local } of taken) {
          if (type === 'ExportSpecifier' && RANDOM_CRYPTO.has(local.name)) report(node, 'random')
          if (type === 'ImportSpecifier' && RANDOM_CRYPTO.has(name.name)) for (const { identifier } of usesOf(node, local.name)) random(identifier)
        }
      }
    }
    const loaded = (node) => {
      const source = moduleLoaded(node)
      if (!source || !RANDOM_PACKAGES.test(source)) return
      const holder = node.parent.type === 'AwaitExpression' ? node.parent.parent : node.parent
      const isSteady = holder.type === 'VariableDeclarator' ? takesSteady(holder, holder.id) : holder.type === 'MemberExpression' && STEADY_UUID.has(holder.property.name)
      if (!(source === 'uuid' && isSteady)) report(node, 'random')
    }
    /** The clock readings among [parts] of the text [node]. */
    const keyed = (node, parts) => {
      const readings = parts.map((part) => clockReading(context, part)).filter(Boolean)
      if (readings.length && !isReport(context, node)) for (const reading of readings) report(reading.node, 'clock')
    }
    return {
      ImportDeclaration: imported,
      ExportNamedDeclaration: imported,
      ExportAllDeclaration: imported,
      ImportExpression: loaded,
      VariableDeclarator(node) {
        const names = node.id.type === 'ObjectPattern' && node.init ? randomNames(context, node.init) : null
        for (const { key, value } of names ? node.id.properties : []) if (names.has(key?.name)) for (const { identifier } of usesOf(node, (value.left ?? value).name)) random(identifier)
      },
      MemberExpression(node) {
        // Math.random = () => 0.5 makes the app steady.
        if (node.parent.type === 'AssignmentExpression' && node.parent.left === node) return
        if (/^(?:random|getRandom)/.test(node.property.name ?? '') && randomNames(context, node.object)?.has(node.property.name)) random(node)
      },
      CallExpression(node) {
        loaded(node)
        const { callee } = node
        // A number of milliseconds made a string is a key; a date made one may be the date itself.
        const [number] = callee.name === 'String' ? node.arguments : calledName(node) === 'toString' ? [callee.object] : []
        if (number && clockReading(context, number)?.isNumber) keyed(node, [number])
        if (calledName(node) === 'join' && callee.object?.type === 'ArrayExpression') keyed(node, callee.object.elements.filter(Boolean))
      },
      TemplateLiteral: (node) => keyed(node, node.expressions),
      BinaryExpression: (node) => isText(context, node) && keyed(node, [node.left, node.right].filter((side) => !isText(context, side))),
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
    'user-event-first': userEventFirst,
    'no-sleep': noSleep,
    'described-markers': describedMarkers,
    'beside-its-component': besideItsComponent,
    'renders-with-providers': rendersWithProviders,
    'seeds-through-the-api': seedsThroughTheApi,
    'parallel-index': parallelIndex,
    'steady-data': steadyData,
  },
}

/** [names] of the plugin registered as [prefix], each an error. */
const errors = (prefix, names) => Object.fromEntries(names.map((name) => [`${prefix}/${name}`, 'error']))

/** eslint-plugin-testing-library's part of react:component-testing. `prefer-user-event` is left to `user-event-first`, which knows a frozen clock. */
const TESTING_LIBRARY_RULES = errors('testing-library', [
  'await-async-events',
  'await-async-queries',
  'await-async-utils',
  'no-container',
  'no-debugging-utils',
  'no-node-access',
  'no-test-id-queries',
  'no-unnecessary-act',
  'no-wait-for-snapshot',
  'prefer-find-by',
  'prefer-presence-queries',
  'prefer-user-event-setup',
])

/**
 * [rule] without its fix. eslint-plugin-testing-library 7.16.3 fixes what a `waitFor` callback holds
 * by moving whole lines, so a callback on one line makes ESLint itself fail on overlapping fixes.
 */
const unfixed = (rule) => ({
  ...rule,
  meta: { ...rule.meta, fixable: undefined },
  create: (context) => rule.create(Object.create(context, { report: { value: ({ fix: _, ...problem }) => context.report(problem) } })),
})

/** The plugin's two rules on what a `waitFor` holds, unfixed, under a name of their own, as a project may register the plugin itself. */
const waitForRules = ({ rules }) => ({
  meta: { name: 'skrymer-ai-wait-for' },
  rules: { 'one-assertion': unfixed(rules['no-wait-for-multiple-assertions']), 'no-side-effects': unfixed(rules['no-wait-for-side-effects']) },
})

const CLASSES = "A class is how it looks, not what the user perceives, and a restyle breaks the test. Assert the visible text, the role or the accessible state, such as toBeDisabled() (react:component-testing)."
const SNAPSHOT = 'A snapshot pins markup nobody chose, so any refactor fails it and it is updated unread. Assert the behaviour the test is named for (react:component-testing).'

/** @vitest/eslint-plugin's part. A project's own assertion helper is named `expect…` or `assert…`. */
const VITEST_RULES = {
  ...errors('vitest', ['no-conditional-expect', 'no-conditional-in-test', 'no-disabled-tests', 'no-focused-tests', 'no-identical-title', 'valid-expect']),
  // A title from a loop's variable or a component is sound.
  'vitest/valid-title': ['error', { allowArguments: true }],
  'vitest/expect-expect': ['error', { assertFunctionNames: ['expect*', 'assert*', '**.expect*', '**.assert*'] }],
  // The rule reads a matcher with what precedes it, so each is named negated and on a promise too.
  'vitest/no-restricted-matchers': [
    'error',
    Object.fromEntries(
      Object.entries({ toHaveClass: CLASSES, toMatchSnapshot: SNAPSHOT, toMatchInlineSnapshot: SNAPSHOT, toMatchFileSnapshot: SNAPSHOT }).flatMap(([name, message]) =>
        ['', 'not.', 'resolves.', 'resolves.not.'].map((before) => [`${before}${name}`, message]),
      ),
    ),
  ],
}

/** eslint-plugin-playwright's part that a page object or a fixture can break too. The page's own element has no role to find it by. */
const PLAYWRIGHT_SUPPORT_RULES = {
  ...errors('playwright', ['no-element-handle', 'no-eval', 'no-networkidle', 'no-page-pause', 'no-wait-for-navigation', 'no-wait-for-selector', 'no-wait-for-timeout', 'prefer-locator']),
  'playwright/no-raw-locators': ['error', { allowed: ['html', 'body'] }],
  'playwright/no-restricted-locators': ['error', [{ type: 'getByTestId', message: 'Find it as a user would: getByRole with a name, getByLabel or getByText. A test id is for an element with none of them, behind a disable comment that says so (web-e2e:e2e-testing).' }]],
}

/** eslint-plugin-playwright's part that a spec alone can break. */
const PLAYWRIGHT_RULES = {
  ...errors('playwright', ['missing-playwright-await', 'no-conditional-expect', 'no-focused-test', 'no-identical-title', 'prefer-web-first-assertions', 'valid-expect', 'valid-title']),
  'playwright/no-skipped-test': ['error', { allowConditional: true }],
  'playwright/expect-expect': ['error', { assertFunctionPatterns: ['(?:^|\\.)(?:expect|assert)'] }],
}

/**
 * The flat-config objects that hold the Vitest tests in [files] to the component and marker rules, the
 * Playwright specs in [e2eFiles] to the marker rule, and everything in [e2eSupport] to the seeding, data
 * and worker rules, each with the rules of the plugins given: [testingLibrary], [vitest] and [playwright].
 */
export function testRules({ files = DEFAULT_FILES, e2eFiles = DEFAULT_E2E_FILES, e2eSupport = DEFAULT_E2E_SUPPORT, clockAdvances = false, providers = false, testingLibrary, vitest, playwright } = {}) {
  const plugins = { 'skrymer-ai-tests': plugin }
  const everyTest = { 'skrymer-ai-tests/described-markers': 'error' }
  return [
    {
      name: 'skrymer-ai/react/test-rules',
      files,
      ignores: e2eFiles,
      plugins,
      rules: {
        'skrymer-ai-tests/cell-by-header': 'error',
        'skrymer-ai-tests/timers-in-act': 'error',
        'skrymer-ai-tests/no-wait-under-fake-timers': clockAdvances ? 'off' : 'error',
        'skrymer-ai-tests/user-event-first': 'error',
        'skrymer-ai-tests/no-sleep': 'error',
        'skrymer-ai-tests/beside-its-component': 'error',
        'skrymer-ai-tests/renders-with-providers': providers ? 'error' : 'off',
        ...everyTest,
      },
    },
    ...(testingLibrary
      ? [{
          name: 'skrymer-ai/react/test-rules/testing-library',
          files,
          ignores: e2eFiles,
          plugins: { 'testing-library': testingLibrary, 'skrymer-ai-wait-for': waitForRules(testingLibrary) },
          // Only Testing Library's own queries: another function named findBy… is no query.
          settings: { 'testing-library/custom-queries': 'off' },
          rules: { ...TESTING_LIBRARY_RULES, ...errors('skrymer-ai-wait-for', ['one-assertion', 'no-side-effects']) },
        }]
      : []),
    ...(vitest ? [{ name: 'skrymer-ai/react/test-rules/vitest', files, ignores: e2eFiles, plugins: { vitest }, rules: VITEST_RULES }] : []),
    { name: 'skrymer-ai/react/test-rules/e2e', files: e2eFiles, plugins, rules: everyTest },
    {
      name: 'skrymer-ai/react/test-rules/e2e-support',
      files: e2eSupport,
      plugins,
      rules: { 'skrymer-ai-tests/seeds-through-the-api': 'error', 'skrymer-ai-tests/parallel-index': 'error', 'skrymer-ai-tests/steady-data': 'error', 'skrymer-ai-tests/no-sleep': ['error', { helpers: true }] },
    },
    ...(playwright
      ? [
          { name: 'skrymer-ai/react/test-rules/playwright-support', files: e2eSupport, plugins: { playwright }, rules: PLAYWRIGHT_SUPPORT_RULES },
          { name: 'skrymer-ai/react/test-rules/playwright', files: e2eFiles, plugins: { playwright }, rules: PLAYWRIGHT_RULES },
        ]
      : []),
  ]
}
