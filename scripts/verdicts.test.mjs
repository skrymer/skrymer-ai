import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from '../plugins/core/scripts/temp-dir.mjs'
import { newestVerdict, sameChange, sha256Of, transcriptsOf, verdictsIn } from './verdicts.mjs'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

/** An agent's transcript under [projects], its reports given as `[time, text]`. */
function agent(projects, { slug = '-repo', id = 'x1', type = 'adversary', model = 'claude-fable-5-2', reports = [], tool = 'SubagentHandback' }) {
  const dir = join(projects, slug, 'session', 'subagents')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `agent-${id}.meta.json`), JSON.stringify({ agentType: type }))
  const file = join(dir, `agent-${id}.jsonl`)
  writeFileSync(file, '')
  for (const [timestamp, message] of reports) appendFileSync(file, `${JSON.stringify({ type: 'assistant', timestamp, message: { model, content: [{ type: 'tool_use', name: tool, input: { message } }] } })}\n`)
  return file
}
const projectsDir = () => tempDir('verdicts-')

test('a verdict is read from the closing lines of what a Fable adversary handed back, and from nothing else', () => {
  // Given reports that end in a verdict, plain, marked up or two in a row, and ones that don't count
  const cases = [
    [{ reports: [['1', `Found nothing.\n\nVERDICT: PASS ${A}`]] }, [['PASS', A]]],
    [{ reports: [['1', `**VERDICT: BLOCK \`${A}\`**\n`]] }, [['BLOCK', A]]],
    [{ reports: [['1', `Both hold.\nVERDICT: PASS ${A}\nVERDICT: BLOCK ${'c'.repeat(64)}`]] }, [['PASS', A], ['BLOCK', 'c'.repeat(64)]]],
    [{ reports: [['1', `You asked for "VERDICT: PASS ${A}".\nVERDICT: PASS ${A}\nBut one thing is open.`]] }, []],
    [{ reports: [['1', `VERDICT: PASS ${A.slice(0, 7)}`]] }, []],
    [{ reports: [['1', `VERDICT: PASS ${A} once the typo is fixed`]] }, []],
    [{ reports: [['1', `VERDICT: PASS ${A}`]], type: 'general-purpose' }, []],
    [{ reports: [['1', `VERDICT: PASS ${A}`]], type: 'core:adversary' }, []],
    [{ reports: [['1', `VERDICT: PASS ${A}`]], model: 'claude-haiku-5-5' }, []],
    [{ reports: [['1', `VERDICT: PASS ${A}`]], tool: 'Bash' }, []],
    [{ reports: [] }, []],
  ]

  // When each is read, Then only a real verdict comes back
  for (const [given, expected] of cases) {
    const projects = projectsDir()
    agent(projects, given)
    assert.deepEqual(verdictsIn(transcriptsOf('/repo', projects)).map(({ verdict, version }) => [verdict, version]), expected, JSON.stringify(given))
  }
})

test('the newest verdict on a version stands, whichever agent, session or worktree gave it', () => {
  // Given a block that the same agent later lifts, and a later block on another version from a worktree's session
  const projects = projectsDir()
  agent(projects, { id: 'one', reports: [['2026-12-24T01:00:00Z', `VERDICT: BLOCK ${A}`], ['2026-12-24T03:00:00Z', `VERDICT: PASS ${A}`]] })
  agent(projects, { id: 'two', slug: '-repo--claude-worktrees-w', reports: [['2026-12-24T02:00:00Z', `VERDICT: BLOCK ${A}`], ['2026-12-24T04:00:00Z', `VERDICT: BLOCK ${B}`]] })
  agent(projects, { id: 'else', slug: '-other', reports: [['2026-12-24T05:00:00Z', `VERDICT: BLOCK ${A}`]] })

  // When the newest is asked for
  const verdicts = verdictsIn(transcriptsOf('/repo', projects))

  // Then the lifted block passes, the other version is blocked, and another repo's session isn't read
  assert.equal(newestVerdict(verdicts, (version) => version === A).verdict, 'PASS')
  assert.equal(newestVerdict(verdicts, (version) => version === B).verdict, 'BLOCK')
  assert.equal(newestVerdict(verdicts, (version) => version === 'c'), undefined)
})

test('no transcripts, and one that can’t be read, give no verdict', () => {
  // Given no projects folder, and an adversary whose meta file is broken
  const projects = projectsDir()
  const file = agent(projects, { reports: [['1', `VERDICT: PASS ${A}`]] })
  writeFileSync(file.replace('.jsonl', '.meta.json'), '{')

  // When they are read, Then nothing is found and nothing throws
  assert.deepEqual(transcriptsOf('/repo', join(projects, 'none')), [])
  assert.deepEqual(verdictsIn(transcriptsOf('/repo', projects)), [])
})

test('a commit is the same change as another when a rebase moved it and changed nothing in it', () => {
  // Given a change, the same one rebased, one that differs by white space alone, and one more commit on top
  const dir = realpathSync(tempDir('same-change-'))
  const git = (...args) => {
    const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd: dir, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    return run.stdout.trim()
  }
  const commit = (file, text) => {
    writeFileSync(join(dir, file), text)
    git('add', '-A')
    git('commit', '-qm', file)
    return git('rev-parse', 'HEAD')
  }
  const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`)
  git('init', '-qb', 'main')
  commit('a.txt', `${lines.join('\n')}\n`)
  git('switch', '-qc', 'change')
  const checked = commit('a.txt', `${lines.with(25, 'changed').join('\n')}\n`)
  git('switch', '-q', 'main')
  commit('a.txt', `new first line\n${lines.join('\n')}\n`)
  git('switch', '-q', 'change')
  git('rebase', '-q', 'main')
  const rebased = git('rev-parse', 'HEAD')
  const spaced = commit('a.txt', `new first line\n${lines.with(25, '  changed').join('\n')}\n`)
  const more = commit('b.txt', 'more\n')

  // And the same edit in the second and in the fifth of six equal blocks
  git('switch', '-q', 'main')
  const blocks = (edited) => Array.from({ length: 6 }, (_, index) => `job:\n  a: 1\n  b: 2\n  c: 3\n  timeout: ${index === edited ? 50 : 5}\n  d: 4\n  e: 5\n  f: 6\n`).join('')
  commit('jobs.yml', blocks(-1))
  git('switch', '-qc', 'second')
  const second = commit('jobs.yml', blocks(1))
  git('switch', '-qc', 'fifth', 'main')
  const fifth = commit('jobs.yml', blocks(4))

  // When each is compared with the checked one, Then only the rebased one is the same
  assert.equal(sameChange(dir, 'main', second, fifth), false)
  assert.equal(sameChange(dir, 'main', checked, checked), true)
  assert.equal(sameChange(dir, 'main', checked, rebased), true)
  assert.equal(sameChange(dir, 'main', checked, spaced), false)
  assert.equal(sameChange(dir, 'main', checked, more), false)
  assert.equal(sameChange(dir, 'main', A, rebased), false)
  assert.equal(sameChange(dir, 'main', A, B), false)
})

test('the agent, the deny rule and the hook are in place', () => {
  // Given this repo's own Claude Code setup
  const root = join(import.meta.dirname, '..')
  const agentText = readFileSync(join(root, '.claude/agents/adversary.md'), 'utf8')
  const { permissions, hooks } = JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'))

  // When it is read, Then the adversary runs on Fable, can't edit and is told the verdict's form, a merge is denied, and briefs are checked
  assert.match(agentText, /^---\nname: adversary\n[^]*\nmodel: fable\n[^]*?---\n/)
  assert.doesNotMatch(agentText, /^tools:.*\b(?:Edit|Write)\b/m)
  assert.match(agentText, /VERDICT: PASS <version>/)
  for (const form of ['gh', 'gh -R *', 'gh --repo *']) assert.ok(permissions.deny.includes(`Bash(${form} pr merge *)`))
  assert.match(hooks.PreToolUse.find(({ matcher }) => matcher === 'Bash').hooks[0].command, /\$CLAUDE_PROJECT_DIR.*scripts\/brief-check\.mjs/)
  assert.equal(sha256Of(Buffer.from('x')), '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881')
})
