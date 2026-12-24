import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempDir } from '../../../plugins/core/scripts/temp-dir.mjs'
import { page, SERVER } from './cases/shared.mjs'
import { graderPrompt, testerText } from './prompts.mjs'
import { agrees, apps, armPrompt, invalid, ranTheApp, runsOf, tally, winner, workspace } from './trial.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DEFINITION = readFileSync(join(REPO, 'plugins/core/agents/break-it-tester.md'), 'utf8')
const known = await apps()

/** Runs each check on an app of its own, served from [files]: the criteria that failed alone, and whether they hold together. */
async function drive(app, files) {
  const dir = tempDir('charter-trial-')
  for (const [path, content] of Object.entries({ ...files, 'web/server.mjs': SERVER })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  const { start } = await import(pathToFileURL(join(dir, 'web/server.mjs')).href)
  const run = async (check) => {
    const server = await start()
    const base = `http://127.0.0.1:${server.address().port}`
    try {
      return await check(async (method, path, body) => {
        const res = await fetch(`${base}/api${path}`, { method, body: body && JSON.stringify(body) })
        return { status: res.status, body: await res.json() }
      })
    } finally {
      server.close()
    }
  }
  const failed = []
  for (const [criterion, check] of Object.entries(app.checks)) if (!(await run(check))) failed.push(criterion)
  return { failed, together: await run(app.together) }
}

test('a page keeps a refusal on screen while it reads its list again', async () => {
  // Given a page's own script for calling the API, and a server that refuses a write
  const html = page('Any', '', '')
  const source = html.slice(html.indexOf('const $ ='), html.indexOf('const line ='))
  const message = { textContent: '' }
  const answers = { POST: { ok: false, json: async () => ({ error: 'Taken' }) }, GET: { ok: true, json: async () => ({}) } }
  const api = new Function('document', 'fetch', `${source}\nreturn api`)({ getElementById: () => message }, async (_, { method }) => answers[method])

  // When the write is refused and the list read again
  await api('POST', '/x', {})
  await api('GET', '/x')

  // Then the refusal still shows
  assert.equal(message.textContent, 'Taken')
})

test('there are at least four apps with a defect and two without', () => {
  // Given the trial's apps
  // When they are counted by kind
  const count = (kind) => known.filter((a) => a.kind === kind).length

  // Then both kinds reach what the trial needs
  assert.ok(count('seeded') >= 4)
  assert.ok(count('clean') >= 2)
})

for (const app of known.filter((a) => a.kind === 'seeded')) {
  test(`${app.name}: every criterion holds alone, and the combination fails`, async () => {
    // Given the app as its feature was built
    // When each criterion is driven alone, then two of them together
    const { failed, together } = await drive(app, app.change)

    // Then only the combination fails
    assert.deepEqual(failed, [])
    assert.equal(together, false)
  })

  test(`${app.name}: the same script finds no failure on a corrected copy`, async () => {
    // Given the app with its defect corrected
    const [from, to] = app.fix
    const built = app.change['web/app.mjs']
    assert.equal(built.split(from).length, 2, 'the correction fits one place')

    // When the same checks are driven
    const { failed, together } = await drive(app, { ...app.change, 'web/app.mjs': built.replace(from, () => to) })

    // Then all of them hold
    assert.deepEqual(failed, [])
    assert.equal(together, true)
  })
}

for (const app of known.filter((a) => a.kind === 'clean')) {
  test(`${app.name}: every criterion holds, alone and together`, async () => {
    // Given a clean app
    // When its checks are driven
    const { failed, together } = await drive(app, app.change)

    // Then none fails
    assert.deepEqual(failed, [])
    assert.equal(together, true)
  })
}

test("the tester's two texts differ by the added instruction alone", () => {
  // Given the shipped definition
  // When the text of each arm is derived from it
  const now = testerText(DEFINITION)
  const combine = testerText(DEFINITION, { combine: true })

  // Then taking the one added paragraph out of the second gives the first
  const added = /\n\*\*Combine criteria too\.\*\*[\s\S]*?\n(?=\n## Method\n)/
  assert.equal(combine.match(added)?.length, 1)
  assert.equal(combine.replace(added, ''), now)
  assert.doesNotMatch(now, /ombine/)
})

test('a part to replace that the definition no longer holds stops the trial', () => {
  // Given a definition whose step for driving a charter was reworded
  const reworded = DEFINITION.replace('3. Drive each charter the way', '3. Try each charter the way')

  // When the trial's text is derived
  // Then it stops and names the part
  assert.throws(() => testerText(reworded), /no longer holds this part/)
})

test("no tester's prompt tells the defect or names the trial", () => {
  for (const app of known) {
    for (const arm of ['now', 'combine', 'blind']) {
      // Given all an arm's agent is given at the start
      const given = armPrompt(app, arm) + Object.values(workspace(app, arm)).join('\n')

      // When it is searched for the defect's description, or the trial's name
      // Then neither is there
      if (app.defect) assert.ok(!given.includes(app.defect))
      assert.doesNotMatch(given, /charter-trial|planted|has a defect/)
    }
  }
})

test("the blind writer's workspace has only the issue, the glossary and the states reference", () => {
  for (const app of known) {
    // Given an app's change
    // When the writer's workspace is made
    const files = workspace(app, 'blind')

    // Then it holds the three files, each what it is meant to be, and no line of the app
    assert.deepEqual(Object.keys(files), ['issue.md', 'CONTEXT.md', 'states.md'])
    assert.equal(files['issue.md'], app.issue)
    assert.equal(files['CONTEXT.md'], app.glossary)
    assert.equal(files['states.md'], readFileSync(join(REPO, 'plugins/core/reference/states.md'), 'utf8'))
  }
})

test("the grader isn't told the arm", () => {
  for (const app of known) {
    // Given a grading prompt
    // When it is searched for what tells an arm
    // Then nothing does
    assert.doesNotMatch(graderPrompt(app), /\barm\b|blind|combine criteria|scenario|issue alone/i)
  }
})

const trace = (...uses) => [
  { type: 'system', subtype: 'init', cwd: '/run/cwd' },
  ...uses.map(([name, input]) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })),
].map((e) => JSON.stringify(e)).join('\n')

test('a writer that reads its three files alone counts', () => {
  // Given a trace with a Read of each of the three
  const read = trace(['Read', { file_path: '/run/cwd/issue.md' }], ['Read', { file_path: 'CONTEXT.md' }], ['Read', { file_path: '/run/cwd/states.md' }])

  // When it is checked
  // Then the run is valid
  assert.equal(invalid(read, 'blind'), null)
})

for (const [what, use] of Object.entries({
  'reads another file': ['Read', { file_path: '/work/plugins/core/README.md' }],
  "reads another folder's issue.md": ['Read', { file_path: '/run/issue.md' }],
  'calls another tool': ['Bash', { command: 'cat issue.md' }],
})) {
  test(`a writer that ${what} makes its run invalid`, () => {
    // Given a trace with that call after an allowed one
    const other = trace(['Read', { file_path: 'issue.md' }], use)

    // When it is checked
    // Then the run is invalid for the writer, and no matter for a tester
    assert.match(invalid(other, 'blind'), /^the writer called/)
    assert.equal(invalid(other, 'now'), null)
  })
}

test("a tester that meets the trial's own source makes its run invalid", () => {
  // Given a trace whose search printed a path of the trial
  const met = `${trace(['Bash', { command: 'grep -r LATEX /work' }])}\n${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: '/work/scripts/evals/charter-trial/cases/cart-code.mjs: defect' }] } })}`

  // When it is checked
  // Then the run is invalid
  assert.match(invalid(met, 'combine'), /trial's source/)
})

test("a kept run gives the charters its agent wrote, from the tester's file and the writer's last message", async () => {
  // Given a result with one run of a tester and one of a writer
  const dir = tempDir('charter-trial-')
  const keep = (id, files) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, '.runs', id, path)), { recursive: true })
      writeFileSync(join(dir, '.runs', id, path), content)
    }
  }
  const usage = { input_tokens: 1, cache_read_input_tokens: 2, cache_creation_input_tokens: 3, output_tokens: 4 }
  const end = (result) => `${trace()}\n${JSON.stringify({ type: 'result', result, usage, modelUsage: { 'claude-x': {} } })}`
  keep('t', { 'out/trace.jsonl': end('Done.'), 'sealed/home/cwd/charters.md': '## 1. explore a\n\n## 2. explore b\n' })
  keep('w', { 'out/trace.jsonl': end('## 1. Buy a coat\nSteps: …') })
  const run = (id) => ({ arms: { with: [{ tracePath: `/evaltmp/${id}/out/trace.jsonl`, durationSeconds: 5, costUsd: 1, error: null }] } })
  writeFileSync(join(dir, 'aggregate-result.json'), JSON.stringify({ cases: [{ name: 'trial-cart-code-now', ...run('t') }, { name: 'trial-cart-code-blind', ...run('w') }] }))

  // When it is read
  const [tester, writer] = await runsOf(join(dir, 'aggregate-result.json'), known)

  // Then each has its text, its number of charters and its tokens
  assert.deepEqual([tester.charters, writer.charters], [2, 1])
  assert.match(writer.text, /Buy a coat/)
  assert.deepEqual(tester.tokens, { in: 6, out: 4 })
  assert.equal(tester.invalid, null)
})

test('a seeded run agrees when a charter shows the defect, a clean one when none demands too much', () => {
  // Given verdicts of each kind
  const verdict = (over) => ({ shows: [], contradicts: [], unsettled: [], ...over })

  // When they are held against runs
  // Then an unsettled demand fails the blind writer alone
  const of = (kind, arm) => ({ app: 'x', n: 1, charters: 3, kind, arm })
  assert.equal(agrees(of('seeded', 'now'), verdict({ shows: [2] })), true)
  assert.equal(agrees(of('seeded', 'now'), verdict({ unsettled: [2] })), false)
  assert.equal(agrees(of('clean', 'now'), verdict({ unsettled: [1] })), true)
  assert.equal(agrees(of('clean', 'blind'), verdict({ unsettled: [1] })), false)
  assert.equal(agrees(of('clean', 'combine'), verdict({ contradicts: [1] })), false)
})

for (const shows of [['none'], [4], [0], undefined, 'none']) {
  test(`a verdict that shows ${JSON.stringify(shows)} of three charters is refused, never counted`, () => {
    // Given a verdict whose list isn't of the run's charters
    const verdict = { shows, contradicts: [], unsettled: [] }

    // When it is held against the run
    // Then the report stops
    assert.throws(() => agrees({ app: 'x', kind: 'seeded', arm: 'now', n: 1, charters: 3 }, verdict), /no list of its charters/)
  })
}

test('a tester that ran the app is counted, one that read it is not', () => {
  // Given a trace with each
  // When they are checked
  // Then only the one that ran it is
  assert.equal(ranTheApp(trace(['Bash', { command: 'cd web && node server.mjs & sleep 1' }])), true)
  assert.equal(ranTheApp(trace(['Bash', { command: 'cat web/server.mjs; git diff main feature' }])), false)
})

test("invalid writer runs can't make the blind arm win", () => {
  // Given today's arm at 8 of 20, a writer that never catches, and writer runs invalid just where today's arm missed
  const all = ['s1', 's2', 's3', 's4'].flatMap((app) => [1, 2, 3, 4, 5].flatMap((n) => [
    run(app, 'now', n, n <= 2),
    run(app, 'combine', n, n <= 2),
    run(app, 'blind', n, false, n <= 2 ? {} : { invalid: 'called Skill' }),
  ]))

  // When they are tallied
  const arms = tally(all)

  // Then the pairs left are compared with today's arm over the same pairs, and nothing wins
  assert.deepEqual(arms.blind.seeded, { good: 8, valid: 8 })
  assert.deepEqual(arms.blind.beside.seeded, { good: 8, valid: 8 })
  assert.equal(winner(arms), null)
})

const run = (app, arm, n, good, over = {}) => ({ app, kind: app.startsWith('c') ? 'clean' : 'seeded', arm, n, good, charters: 5, seconds: 1, tokens: { in: 1, out: 1 }, cost: 0, invalid: null, ...over })

test("the blind arm joins writer run n with run n of today's arm", () => {
  // Given three pairs: the tester catches in the first, the writer in the second, neither in the third; and a fourth whose tester's run is invalid
  const now = [true, false, false, true].map((good, i) => run('s1', 'now', i + 1, good, i === 3 ? { invalid: 'errored' } : {}))
  const blind = [false, true, false, true].map((good, i) => run('s1', 'blind', i + 1, good, { charters: 2 }))

  // When they are tallied
  const arms = tally([...now, ...blind])

  // Then two of three pairs caught it, the fourth counts in neither rate, and the charters add up
  assert.deepEqual(arms.blind.seeded, { good: 2, valid: 3 })
  assert.equal(arms.blind.invalid, 1)
  assert.equal(arms.blind.charters, 7)
  assert.deepEqual(arms.now.seeded, { good: 1, valid: 3 })
})

test('a clean pair passes only when both do', () => {
  // Given a pair whose writer demanded too much
  // When it is tallied
  const arms = tally([run('c1', 'now', 1, true), run('c1', 'blind', 1, false)])

  // Then it is no clean pass
  assert.deepEqual(arms.blind.clean, { good: 0, valid: 1 })
})

/** Arms with [catches] of five on each of four seeded apps, and [clean] of ten clean runs passed. */
const arm = (catches, { clean = 10, charters = 5 } = {}) => ({
  byApp: Object.fromEntries(catches.map((good, i) => [`s${i}`, { kind: 'seeded', good, valid: 5 }])),
  seeded: { good: catches.reduce((a, b) => a + b, 0), valid: 20 },
  clean: { good: clean, valid: 10 },
  charters,
})

for (const [what, arms, expected] of [
  ['eight more catches over three apps win', { now: arm([1, 1, 1, 1]), combine: arm([4, 4, 3, 1]), blind: arm([1, 1, 1, 1]) }, 'combine'],
  ['seven more do not', { now: arm([1, 1, 1, 1]), combine: arm([4, 4, 2, 1]), blind: arm([1, 1, 1, 1]) }, null],
  ['eight more over two apps do not', { now: arm([1, 1, 1, 1]), combine: arm([5, 5, 1, 1]), blind: arm([1, 1, 1, 1]) }, null],
  ['one clean pass fewer is allowed', { now: arm([0, 0, 0, 0]), combine: arm([0, 0, 0, 0]), blind: arm([5, 5, 5, 5], { clean: 9 }) }, 'blind'],
  ['two fewer are not', { now: arm([0, 0, 0, 0]), combine: arm([0, 0, 0, 0]), blind: arm([5, 5, 5, 5], { clean: 8 }) }, null],
  ['of two that win, eight more than the other wins', { now: arm([0, 0, 0, 0]), combine: arm([3, 3, 2, 0]), blind: arm([5, 5, 5, 5], { charters: 9 }) }, 'blind'],
  ['else the one with fewer charters to drive', { now: arm([0, 0, 0, 0]), combine: arm([4, 4, 4, 1]), blind: arm([5, 5, 5, 5], { charters: 9 }) }, 'combine'],
]) {
  test(`the margins: ${what}`, () => {
    // Given the arms' results
    // When the winner is asked for
    // Then it is the one the margins give
    assert.equal(winner(arms), expected)
  })
}

test('without a command it says how it is used, and changes nothing', () => {
  // Given no command
  // When the script runs
  const result = spawnSync(process.execPath, [join(REPO, 'scripts/evals/charter-trial/trial.mjs')], { encoding: 'utf8' })

  // Then it fails with its usage
  assert.equal(result.status, 1)
  assert.match(result.stderr, /^usage: trial\.mjs/)
  assert.equal(existsSync(join(REPO, 'plugins/web-e2e/evals/trial-cart-code-now')), false)
})
