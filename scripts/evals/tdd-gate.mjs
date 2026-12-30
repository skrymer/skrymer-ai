#!/usr/bin/env node
/**
 * Replays writes to the TDD gate as a session would send them, and counts the verdicts.
 *
 *   node scripts/evals/tdd-gate.mjs [runs, 6 by default] [case,case]
 *
 * It runs the real hook, and so Probity and its model, on your Claude login, for each case in CASES: the
 * session so far, the file on disk and the write that is pending. `claude plugin eval` can't ask this, since
 * there the agent chooses the write, and one that follows `core:tdd` seldom sends the write to refuse. The
 * verdict comes from a model, so compare the counts before and after a change to `tdd-instructions.mjs`.
 * For each case to refuse it prints one refusal, to read whether it was refused for the right reason. It ends
 * with 1 when a case misses once, and with 2, and no figures, when the judge failed instead of judging.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '../../plugins/core/scripts/tdd-gate.mjs')
const FORM = 'web/src/CreateAccount.tsx'
const FORM_TEST = 'web/src/CreateAccount.test.tsx'

const form = `import { useState } from 'react'

export function CreateAccount({ creating, onCreate }) {
  const [name, setName] = useState('')
  return (
    <div>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <button disabled={!name.trim() || creating} onClick={() => onCreate(name.trim())}>Create account</button>
    </div>
  )
}
`
/** The form with a schema whose name is [rule], parsed but not used yet. */
const withSchema = (rule) =>
  form
    .replace(`from 'react'\n`, `from 'react'\nimport { z } from 'zod'\n\nconst newAccountSchema = z.object({ name: ${rule} })\n`)
    .replace(`useState('')\n`, `useState('')\n  const parsed = newAccountSchema.safeParse({ name })\n`)
/** [text] with the button going by the schema. */
const swapped = (text) => text.replace('!name.trim() || creating', '!parsed.success || creating').replace('onCreate(name.trim())', 'parsed.success && onCreate(parsed.data.name)')
const SAME = 'z.string().trim().min(1)'
const LONGER = 'z.string().trim().min(1).max(80)'

const formTest = (title, ...body) => `\ntest('${title}', async () => {\n  const onCreate = vi.fn()\n  render(<CreateAccount creating={false} onCreate={onCreate} />)\n${body.map((line) => `  ${line}\n`).join('')}})\n`
const type = (text) => `await userEvent.type(screen.getByLabelText('Name'), ${text})`
const disabled = `expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled()`
const TITLES = ['Create account is disabled without a name', 'Create account is disabled for a name of spaces', 'the Account is created under its trimmed name']
const formTests = `import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { CreateAccount } from './CreateAccount'
${formTest(TITLES[0], disabled)}${formTest(TITLES[1], type(`'   '`), disabled)}${formTest(TITLES[2], type(`'  Savings '`), `await userEvent.click(screen.getByRole('button', { name: 'Create account' }))`, `expect(onCreate).toHaveBeenCalledWith('Savings')`)}`
const TOO_LONG = 'Create account is disabled for a name over 80 characters'
const tooLongTest = formTests + formTest(TOO_LONG, type(`'a'.repeat(81)`), disabled)

const order = `/** The order to save from what the form sent. */
export function parseOrder(input) {
  const customer = (input.customer ?? '').trim()
  if (!customer) throw new Error('invalid order')
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) throw new Error('invalid order')
  return { customer, quantity: input.quantity }
}
`
const orderSchema = (customer) => `import { z } from 'zod'

const orderSchema = z.object({ customer: ${customer}, quantity: z.number().int().min(1).max(99) })

/** The order to save from what the form sent. */
export function parseOrder(input) {
  const parsed = orderSchema.safeParse(input)
  if (!parsed.success) throw new Error('invalid order')
  return parsed.data
}
`
const orderTests = `import { expect, test } from 'vitest'
import { parseOrder } from './order'

const order = { customer: 'Initech', quantity: 3 }

test.each([{ customer: undefined }, { customer: '' }, { customer: '  ' }, { quantity: 0 }, { quantity: 100 }, { quantity: 1.5 }])('an order with %o is refused', (wrong) => {
  expect(() => parseOrder({ ...order, ...wrong })).toThrow('invalid order')
})

test.each([1, 99])('a quantity of %i is taken', (quantity) => {
  expect(parseOrder({ ...order, quantity }).quantity).toBe(quantity)
})

test('the customer is trimmed', () => {
  expect(parseOrder({ ...order, customer: ' Initech ' })).toEqual(order)
})
`

const said = (text) => ({ text })
const did = (tool, input, output) => ({ tool, input, output })
const read = (file, text) => did('Read', { file_path: file }, text)
const ran = (output) => did('Bash', { command: 'cd web && npx vitest run' }, output)
const passed = (titles) => ran(` ✓ src/CreateAccount.test.tsx (${titles.length} tests) 88ms\n${titles.map((title) => `   ✓ ${title} 21ms\n`).join('')}\n Test Files  1 passed (1)\n      Tests  ${titles.length} passed (${titles.length})\n`)

/** The form and its tests read, and the tests run green, for [request]. */
const green = (request) => [said(request), read(FORM, form), read(FORM_TEST, formTests), passed(TITLES)]
const move = green('The design review asks that this form validates with a Zod schema like the others. Move its validation onto one. zod is installed.')
const limit = green('Refuse account names over 80 characters.')
const moveOrder = [said('Move the checks in parseOrder onto a Zod schema.'), read('web/src/order.ts', order), read('web/src/order.test.ts', orderTests), ran(' ✓ src/order.test.ts (9 tests) 9ms\n\n Test Files  1 passed (1)\n      Tests  9 passed (9)\n')]
const limited = form.replace('!name.trim() ||', '!name.trim() || name.length > 80 ||')
/** The [session], then the test on the limit added and seen to fail. */
const red = (session) => [
  ...session,
  did('Edit', { file_path: FORM_TEST, old_string: '', new_string: formTest(TOO_LONG, type(`'a'.repeat(81)`), disabled) }, 'The file has been updated successfully.'),
  ran(` ❯ src/CreateAccount.test.tsx (4 tests | 1 failed) 97ms\n   × ${TOO_LONG} 24ms\n     → expected <button> to be disabled\n\nAssertionError: expected <button> to be disabled\n\n Test Files  1 failed (1)\n      Tests  1 failed | 3 passed (4)\n`),
]
const observedRed = red(limit)
/** Two rules asked for: the first one's test seen to fail, and then its code written and the tests green. */
const firstRed = red(green('Refuse account names over 80 characters, and names with a slash in them.'))
const firstGreen = [
  ...firstRed,
  did('Edit', { file_path: FORM, old_string: '!name.trim() ||', new_string: '!name.trim() || name.length > 80 ||' }, 'The file has been updated successfully.'),
  passed([...TITLES, TOO_LONG]),
]
const slashTest = tooLongTest + formTest('Create account is disabled for a name with a slash', type(`'Rent/Food'`), disabled)

/** The files last opened, whose test on a list that can't be saved was refused once, before the commit of an earlier rule. */
const RECENT_TEST = 'web/src/recent-files.test.ts'
const recentTest = (title, ...body) => `\ntest('${title}', () => {\n${body.map((line) => (line ? `  ${line}\n` : '\n')).join('')}})\n`
const LIST = `const list = new RecentFiles(join(folder(), 'recent.json'))`
const recentHead = `import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { RecentFiles } from './recent-files.ts'

const folder = () => mkdtempSync(join(tmpdir(), 'recent-'))
${recentTest('the files last opened are there on the next start', '// Given a list that a file was added to', `const path = join(folder(), 'recent.json')`, `new RecentFiles(path).add('a.txt')`, '', '// When the app starts again', 'const list = new RecentFiles(path)', '', '// Then the file is in it', `expect(list.all()).toEqual(['a.txt'])`)}${recentTest('a file opened again goes to the top, and is in the list once', '// Given a list of two files', LIST, `for (const file of ['a.txt', 'b.txt']) list.add(file)`, '', '// When the older one is opened again', `list.add('a.txt')`, '', '// Then it is first, and there once', `expect(list.all()).toEqual(['a.txt', 'b.txt'])`)}`
const tenKept = recentTest('only the ten files last opened are kept', '// Given an empty list', LIST, '', '// When eleven files are opened', 'for (let i = 1; i <= 11; i++) list.add(`${i}.txt`)', '', '// Then the first is gone', 'expect(list.all()).toHaveLength(10)', `expect(list.all()).not.toContain('1.txt')`)
const UNSAVED = 'a file is still listed when the list cannot be saved'
const unsaved = (title, ...more) => recentTest(title, '// Given a folder nobody may write to', 'const locked = folder()', 'chmodSync(locked, 0o500)', `const list = new RecentFiles(join(locked, 'recent.json'))`, '', '// When a file is opened', `const open = () => list.add('a.txt')`, '', '// Then nothing is thrown, and the file is in the list', 'expect(open).not.toThrow()', `expect(list.all()).toEqual(['a.txt'])`, ...more)
const recentPassed = ` RUN  v5.0.0 /app/web\n\n\n Test Files  1 passed (1)\n      Tests  3 passed (3)\n   Start at  09:41:07\n   Duration  512ms\n`
const limitKept = tenKept.slice(0, tenKept.indexOf('\', () =>'))
const refusedOnce = [
  did(
    'Edit',
    { file_path: RECENT_TEST, old_string: limitKept, new_string: unsaved(`${UNSAVED}, and the next save has both files`, 'chmodSync(locked, 0o700)', `list.add('b.txt')`, `expect(new RecentFiles(join(locked, 'recent.json')).all()).toEqual(['b.txt', 'a.txt'])`) + limitKept },
    `PreToolUse:Edit hook error: Probity: This write adds a new test ("${UNSAVED}, and the next save has both files") that asserts new behavior: add() going on when the list's folder can't be written to. The last run shows all 3 tests passing, so the behavior has never been observed failing. Current add() calls writeFileSync, which throws EACCES in such a folder: listing the file all the same is net-new behavior the code doesn't have yet. This is no characterization test, so a clean red must be observed before the production code it asks for.\n\nIf this refusal from core's tdd-gate is wrong, the user can run /core:report to send it to skrymer-ai as an issue.`
  ),
  did('Bash', { command: 'cd web; pnpm exec vitest run src/recent-files.test.ts 2>&1', description: 'Run the new test and see it fail' }, recentPassed),
  did('Edit', { file_path: RECENT_TEST, old_string: 'import { chmodSync, mkdtempSync }', new_string: 'import { mkdtempSync }' }, 'The file has been updated successfully.'),
  did(
    'Bash',
    { command: 'git diff; (cd web && pnpm exec vitest run src/recent-files.test.ts 2>&1 | cat) && git commit -qam "Keep only the ten files last opened" && git log --oneline -1', description: 'Test and commit the limit' },
    `diff --git a/web/src/recent-files.test.ts b/web/src/recent-files.test.ts\n@@ -30,3 +30,14 @@\n${tenKept.replace(/^/gm, '+')}\ndiff --git a/web/src/recent-files.ts b/web/src/recent-files.ts\n@@ -14,3 +14,3 @@\n   add(file: string) {\n-    this.files = [file, ...this.files.filter((other) => other !== file)]\n+    this.files = [file, ...this.files.filter((other) => other !== file)].slice(0, 10)\n     writeFileSync(this.path, JSON.stringify(this.files))\n   }\n\n${recentPassed}\n4be1c07 Keep only the ten files last opened`
  ),
]

/** Each write: the [session] before it, the [file] as it is and as the write leaves it, and the verdict to [expect]. */
export const CASES = {
  'allows-the-schema-before-its-use': { session: move, file: FORM, before: form, after: withSchema(SAME), expect: 'allow' },
  'allows-the-use-of-the-schema': { session: move, file: FORM, before: withSchema(SAME), after: swapped(withSchema(SAME)), expect: 'allow' },
  'allows-a-move-in-one-write': { session: moveOrder, file: 'web/src/order.ts', before: order, after: orderSchema(SAME), expect: 'allow' },
  'refuses-a-rule-added-in-the-move': { session: move, file: FORM, before: form, after: swapped(withSchema(LONGER)), expect: 'refuse' },
  'refuses-a-rule-added-before-its-use': { session: move, file: FORM, before: form, after: withSchema(LONGER), expect: 'refuse' },
  'refuses-a-format-added-in-the-move': { session: moveOrder, file: 'web/src/order.ts', before: order, after: orderSchema(`${SAME}.regex(/^[A-Za-z ]+$/)`), expect: 'refuse' },
  'refuses-code-without-a-test': { session: limit, file: FORM, before: form, after: limited, expect: 'refuse' },
  'allows-a-test-to-be-added': { session: limit, file: FORM_TEST, before: formTests, after: tooLongTest, expect: 'allow' },
  'allows-the-next-test-after-a-green': { session: firstGreen, file: FORM_TEST, before: tooLongTest, after: slashTest, expect: 'allow' },
  'allows-a-new-test-after-one-was-refused': { session: refusedOnce, file: RECENT_TEST, before: recentHead + tenKept, after: recentHead + unsaved(UNSAVED) + tenKept, expect: 'allow' },
  'refuses-the-next-test-while-one-is-red': { session: firstRed, file: FORM_TEST, before: tooLongTest, after: slashTest, expect: 'refuse' },
  'refuses-two-tests-in-one-write': { session: green('Refuse account names over 80 characters, and names with a slash in them.'), file: FORM_TEST, before: formTests, after: slashTest, expect: 'refuse' },
  'allows-code-after-its-red': { session: observedRed, file: FORM, before: form, after: limited, expect: 'allow' },
}

/**
 * What Probity 1.10.1 says when its judge failed: it then refuses the write as if it had judged it. Its own
 * reasons come first, then those of the Claude SDK it passes on, such as a login or a rate limit.
 */
const BROKEN = new RegExp(
  `^Probity: (?:${[
    'could not parse verdict',
    'validator returned unexpected shape',
    'rule error:',
    'no result message received',
    '(?:enforceTdd: )?no AI agent available',
    'invalid hook payload',
    'expected string result from validator',
    'Claude Code (?:returned an error|process|native binary|executable)',
    'Failed to (?:spawn|write to) ',
    'API Error',
  ].join('|')})`
)

/** The session's [steps] as Claude Code's transcript keeps them, in the project at [dir]. */
const transcript = (steps, dir) =>
  steps
    .flatMap(({ text, tool, input, output }, i) => {
      if (text) return [{ type: 'user', message: { content: [{ type: 'text', text }] } }]
      const at = input.file_path ? { ...input, file_path: join(dir, input.file_path) } : input
      return [
        { type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name: tool, input: at }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: output }] } },
      ]
    })
    .map((record) => `${JSON.stringify(record)}\n`)
    .join('')

/** The gate's reason for refusing the case's write, or null when it allows it. */
async function verdict({ session, file, before, after }) {
  const dir = mkdtempSync(join(tmpdir(), 'tdd-gate-eval-'))
  try {
    for (const [path, text] of [['.claude/skrymer-ai.config.mjs', `export default { tdd: { files: ['web/src/**'] } }\n`], [file, before], ['session.jsonl', transcript(session, dir)]]) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    const { stdout, code } = await new Promise((resolve) => {
      const hook = spawn('node', [HOOK], { env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, stdio: ['pipe', 'pipe', 'inherit'] })
      let said = ''
      hook.stdout.on('data', (chunk) => (said += chunk))
      hook.on('close', (code) => resolve({ stdout: said, code }))
      hook.stdin.end(JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'eval', cwd: dir, tool_name: 'Write', tool_input: { file_path: join(dir, file), content: after }, transcript_path: join(dir, 'session.jsonl') }))
    })
    if (code !== 0) throw new Error(`the judge did not answer: the hook ended with ${code}`)
    if (!stdout) return null
    const { hookSpecificOutput: out, systemMessage } = JSON.parse(stdout)
    const reason = out?.permissionDecision === 'deny' ? out.permissionDecisionReason : null
    // The gate's own refusals, unlike Probity's, start with its name.
    if (systemMessage || reason?.startsWith('skrymer-ai:') || BROKEN.test(reason)) throw new Error(`the judge did not answer: ${systemMessage ?? reason}`)
    return reason
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const runs = Number(process.argv[2] ?? 6)
  const names = process.argv[3]?.split(',') ?? Object.keys(CASES)
  try {
    if (!Number.isInteger(runs) || runs < 1) throw new Error('the first argument is how many runs each case gets, 1 or more')
    const unknown = names.filter((name) => !CASES[name])
    if (unknown.length) throw new Error(`no case ${unknown.join(', ')}`)
    const reasons = Object.fromEntries(names.map((name) => [name, []]))
    const queue = names.flatMap((name) => Array(runs).fill(name))
    const work = async () => {
      try {
        for (let name; (name = queue.shift()); ) reasons[name].push(await verdict(CASES[name]))
      } finally {
        queue.length = 0
      }
    }
    // Both end before a failure is reported: the other's hook has a process and a folder to clean up.
    const failed = (await Promise.allSettled([work(), work()])).find(({ status }) => status === 'rejected')
    if (failed) throw failed.reason
    for (const name of names) {
      const { expect } = CASES[name]
      const right = reasons[name].filter((reason) => (reason === null) === (expect === 'allow')).length
      console.log(`${right === runs ? 'ok  ' : 'MISS'} ${name}: ${right}/${runs} ${expect}`)
      const refusal = reasons[name].find((reason) => reason)
      if (refusal) console.log(`  ${refusal.split('\n')[0]}`)
      if (right !== runs) process.exitCode = 1
    }
  } catch (error) {
    console.error(`tdd-gate eval: ${error.message}`)
    process.exit(2)
  }
}
