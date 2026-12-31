#!/usr/bin/env node
/**
 * Proves a fix is pinned: applies the mutation that undoes it to a throwaway copy of the
 * project, runs the named test there, and records the red the resolutions pack cites. The
 * source tree is never touched.
 *
 *   node red-proof.mjs <label> --file <path> --find <text> --replace <text> --test <name>
 *
 * The mutation replaces text that is in the file exactly once. The test runs through the runner
 * whose test files declare it (test-runners.mjs, ADR 0063), one of the further ones a pack or stack
 * declares as `testRunners`, else the `test` command of the stack whose root holds the file. Where two
 * hold the name, it asks for the runner before it, `playwright: cart > pays`. The command runs with `{test}` standing for the name and
 * `{testPattern}` for a regex matching that name exactly, for a runner that reads the name as a
 * pattern, or `{testTitle}` for one that puts a project or file name before it. Each pack names the form its runner takes as `testName.form` (Gradle's FQ class and
 * method, `acme.CartTest.adds an item`; Vitest's full name, `cart > total > handles zero`), which the
 * acceptance ledger is briefed with, and a line for an unfound name repeats it. A runner that fails
 * when no test has the name, rather than running none, names what it prints then as
 * `testName.unknown` (Gradle's "No tests found for given includes"), so that failure is the
 * ledger's to correct too. A filter that selects by class and method while its report names a case
 * as JUnit displays it says so as `testName.byClass`: Gradle 9.1 with JUnit 5.13 writes a
 * @DisplayName test as `<testcase name="adds an item" classname="acme.CartTest">` and a parameterised
 * method's cases as `[1] 1`, the method in no attribute, so the method's cases are those of its class
 * (JUnit, Display Names: https://docs.junit.org/6.1.3/writing-tests/display-names.html). The test
 * must pass on the copy first, so a runner that is missing or a test that fails anyway can't stand
 * in for the red. A run with the mutation
 * where the test fails is the red: its log, with the HEAD and `git status` it ran on, goes to
 * `skrymer-ai/red/<label>.log` in the repo's git dir, and the script prints the FIXED cell that
 * cites it. The log of a red ends `red: <test>`, which the pack lint looks for: a proof that
 * stopped leaves its log too, without that line. Each red is listed beside the logs (red-log.mjs),
 * so the lint tells it from a log written by hand. A test that passes with the mutation applied doesn't pin the fix, and the run fails.
 *
 * A failing exit alone isn't the red: a compile error, a test file that doesn't load, or a run
 * killed by a signal fails too, without the test running. So the runner's JUnit report says which
 * tests ran: a command writes it to `{report}` (Vitest's `--outputFile.junit`, Node's
 * `--test-reporter-destination`), or a pack names the folder its runner writes reports to as
 * `testReports` (Gradle's `build/test-results/test`). The named test must run and pass without the
 * mutation, and run and fail with it. A command with neither can't confirm it, and says so.
 *
 * With `--ledger <transcript>`, it proves the acceptance ledger's `MET (test: <name>)` rows
 * instead, each by the mutation the ledger's report names for it (ledger-report.mjs, ADR 0049).
 * Where the shell can't read the transcript, a file holding the report saved whole stands for it.
 * It prints one line per row: `<id>: MET: <name> — red <log>`, the cell the pack's Ledger table
 * cites; `MISSING` when the test passed against the mutant, so nothing pins the criterion;
 * `LEDGER` when the mutation doesn't apply or its test doesn't run, the ledger's error to correct;
 * or `STOP` when the run proved nothing. A report fault is a LEDGER line too: a MET in none of the
 * ledger's forms, an id two rows share, or a mutation that won't read or names no MET (test) row.
 * The ledger names each file from the repo's top, as the diff does, and its find text is on one
 * line. Each log is named `<label>-<id>`, the label being the ledger's name (`acceptance-ledger` by
 * default, `acceptance-ledger-2` for a re-run). It fails unless every row is MET.
 *
 * A list of a criterion's parts (criterion-parts.mjs) is proved the same way, as often as the build adds to it,
 * so a row with a red for its test and mutation runs no test again. An acceptance ledger's rows always run.
 *
 * The copy holds what git tracks and what it would track, and links each `node_modules` in the
 * project root and the stack root, so a JavaScript stack's tests can run without a reinstall. The
 * test runs with `pnpm_config_verify_deps_before_run=false`: the copy's dependencies are the
 * project's own, and pnpm's check before a run would install through the links, leaving the
 * project's packages pointing into the copy once it is deleted. Other runners ignore it.
 */

import { spawnSync } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { escapeRegex, loadConfig } from './config.mjs'
import { fileInProject, isPartsList, redOf } from './criterion-parts.mjs'
import { ledgerReport, mutationsOf, testRows } from './ledger-report.mjs'
import { recordRed } from './red-log.mjs'
import { markDeclaredRunners, runnerFor } from './test-runners.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')

/**
 * Why a proof stopped short of a red: `green` when the named test passed against the mutant, so it
 * doesn't pin what the mutation undoes; `mutation` when the mutation or the test it names is at
 * fault (text not there exactly once, no test by that name, a mutant that doesn't load); `run`
 * for anything else, such as a runner that can't start or a test failing without the mutation.
 */
class Stop extends Error {
  constructor(message, kind = 'run') {
    super(message)
    this.kind = kind
  }
}

const USAGE = 'usage: red-proof.mjs <label> --file <path> --find <text> --replace <text> --test <name>\n       red-proof.mjs --ledger <transcript> [--label <name>]'
/** What each kind of stop makes of a ledger's MET (test) row, and the line that says where such rows go. */
const LEDGER_OUTCOMES = {
  green: { cell: 'MISSING', next: 'A MISSING row is a finding for fix-or-justify, never a MET.' },
  mutation: { cell: 'LEDGER', next: "A LEDGER row is the ledger's error to correct. Before the second round is judged, that round's ledger corrects it: run it with the next --label, and prove its rows. Once that round has been judged, no ledger runs again: row it under Resolutions as a finding of this ledger, prove its test with red-proof.mjs <label>, by a name the runner takes and a mutation that applies, for that row's FIXED cell, and write MISSING → <that row's id> in the Ledger table." },
  run: { cell: 'STOP', next: 'A STOP row proved nothing: fix what it names, and prove the ledger again.' },
}
/** Where the rows of a list of parts go instead: the build that wrote the list mends them. */
const PARTS_NEXT = {
  green: 'A MISSING row has no test that fails without its part: that test is the next red. Then prove the list again.',
  mutation: "Correct each LEDGER row's test or mutation in the list, and prove it again.",
  run: 'A STOP row proved nothing: fix what it names, and prove the list again.',
}

async function main(argv, projectDir) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { file: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' }, test: { type: 'string' }, ledger: { type: 'string' }, label: { type: 'string' } },
  })
  const { file, find, replace, test, ledger, label: ledgerLabel = 'acceptance-ledger' } = values
  if (ledger !== undefined) {
    if (positionals.length || [file, find, replace, test].some((value) => value !== undefined)) throw new Stop(USAGE)
    return proveLedger(ledger, ledgerLabel, projectDir)
  }
  if (positionals.length !== 1 || [file, find, replace, test].includes(undefined) || values.label !== undefined) throw new Stop(USAGE)
  const [label] = positionals
  const config = await projectConfig(label, projectDir)
  const { logPath } = await prove(config, projectDir, { label, file, find, replace, test })
  process.stdout.write(`FIXED: ${test} — red ${logPath}\n`)
}

/**
 * Proves each MET (test) row of the acceptance ledger whose transcript is at [path] by the
 * mutation the row names, and prints one line per row: `<id>: MET: <test> — red <log>`, the cell
 * the pack cites, or MISSING, LEDGER or STOP with why. What the report gets wrong comes first, a
 * LEDGER line each: a Mutations block that won't read (as `Mutations:`), a MET in none of the
 * ledger's forms, an id two rows share, a mutation for no MET (test) row. Logs are named `<label>-<id>`.
 */
async function proveLedger(path, label, projectDir) {
  const parts = isPartsList(projectDir, path)
  // The list is written as it stands, with no markup escaped.
  const report = parts ? readFileSync(path, 'utf8') : ledgerReport(path)
  if (report === undefined) throw new Stop(`there is no transcript or saved report at ${path}.`)
  if (report === null) throw new Stop(`${path} holds no hand-back through SubagentHandback, so there is no ledger report to prove.`)
  const { rows, faults } = testRows(report)
  const { mutations, problems } = mutationsOf(report)
  const kinds = new Set()
  const outcome = (id, kind, message) => {
    kinds.add(kind)
    process.stdout.write(`${id}: ${LEDGER_OUTCOMES[kind].cell}: ${message}\n`)
  }
  for (const problem of problems) outcome('Mutations', 'mutation', problem)
  for (const { id, message } of faults) outcome(id, 'mutation', message)
  const named = new Set([...rows, ...faults].map(({ id }) => id))
  for (const id of mutations.keys()) if (!named.has(id)) outcome(id, 'mutation', `a mutation names ${id}, which is no MET (test) row.`)
  const config = rows.length ? await projectConfig(label, projectDir) : null
  for (const { id, test } of rows) {
    const mutation = mutations.get(id)
    try {
      if (!/^[\w.-]+$/.test(id)) throw new Stop(`"${id}" is no row id: use letters, digits, dots and dashes, such as AC-1.`, 'mutation')
      if (!mutation) throw new Stop('the row names no mutation under the report\'s "Mutations" heading.', 'mutation')
      if (mutation.find.includes('\n')) throw new Stop('the mutation\'s find text spans lines; it is text on one line, so `grep -oF` counts it as red-proof does.', 'mutation')
      // The ledger names the file from the repo's top, as the diff and `git show` do; the proof takes it from the project.
      const file = fileInProject(projectDir, mutation)
      const recorded = parts && redOf(projectDir, { ...mutation, file, test })
      const { logPath, note } = recorded ? { logPath: recorded, note: '' } : await prove(config, projectDir, { label: `${label}-${id}`, ...mutation, file, test, pinned: 'the criterion', quiet: true })
      process.stdout.write(`${note && `${id}: ${note}`}${id}: MET: ${test} — red ${logPath}\n`)
    } catch (error) {
      if (!(error instanceof Stop)) throw error
      outcome(id, error.kind, error.message)
    }
  }
  if (!rows.length && !kinds.size) process.stdout.write('The ledger has no MET (test) rows to prove.\n')
  for (const kind of Object.keys(LEDGER_OUTCOMES)) if (kinds.has(kind)) process.stdout.write(`${parts ? PARTS_NEXT[kind] : LEDGER_OUTCOMES[kind].next}\n`)
  if (kinds.size) process.exitCode = 1
}

/** The project config, after checking the [label] a log is named by. */
async function projectConfig(label, projectDir) {
  if (!/^[\w.-]+$/.test(label)) throw new Stop(`"${label}" is not a label: use letters, digits, dots and dashes, such as CR-1.`)
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  await markDeclaredRunners(config, projectDir)
  return config
}

/**
 * Applies the mutation to a throwaway copy, runs [test] there without it and with it, and returns
 * the red's log path, or throws a Stop of the kind that says why there is no red.
 */
async function prove(config, projectDir, { label, file, find, replace, test, pinned = 'the fix', quiet = false }) {
  const inProject = relative(projectDir, resolve(projectDir, file))
  if (!inProject || inProject.startsWith('..') || isAbsolute(inProject)) throw new Stop(`${file} is outside the project, and a mutation changes a file in it.`, 'mutation')
  if (!existsSync(resolve(projectDir, file))) throw new Stop(`${file} is not in the project.`, 'mutation')
  const source = readFileSync(resolve(projectDir, file), 'utf8')
  const times = source.split(find).length - 1
  if (times !== 1) throw new Stop(`"${find}" is in ${file} ${times} times; a mutation replaces text that is there exactly once.`, 'mutation')

  const top = git(projectDir, 'rev-parse', '--show-toplevel')
  const inTop = relative(realpathSync(top), realpathSync(resolve(projectDir, file)))
  // A link inside the project can still lead out of the repo, where the copy can't hold it.
  if (inTop.startsWith('..') || isAbsolute(inTop)) throw new Stop(`${file} leads outside the repo, and a mutation changes a file in it.`, 'mutation')
  const projectFromTop = relative(realpathSync(top), realpathSync(projectDir))
  const tracked = git(top, 'ls-files', '-co', '--exclude-standard', '-z').split('\0').filter(Boolean)
  const { runner: stack, name, unrun, shared } = runnerFor(config, projectDir, tracked.map((path) => relative(projectFromTop, path)).filter((path) => !path.startsWith('..')), { test, file: inProject })
  if (shared) throw new Stop(`"${test}" is a test of ${shared.length} runners: ${shared.map(({ label, path }) => `${label} (${path})`).join(' and ')}. Name the runner before it, such as "${shared.at(-1).label}: ${test}".`, 'mutation')
  // A test no configured runner runs is the config's gap, so running the ledger again can't mend it.
  const unconfigured = unrun && `"${test}" is declared in ${unrun}, which no configured runner has among its test files, so nothing ran it. Declare its runner under the stack's \`testRunners\` in the project config, with those files, and prove it again.${stack?.name ? ` If the stack's own command does run that file, the name isn't in its form, ${stack.name.form}.` : ''}`
  if (!stack) throw new Stop(unconfigured || `no stack whose root holds ${file} has a test command. A pack's \`test\`, or a stack's own, names one.`)
  // The runner's root as the repo's top sees it, for a project in a folder of its repo.
  const rootFromTop = join(projectFromTop, stack.root)
  const copy = mkdtempSync(join(tmpdir(), 'red-proof-'))
  try {
    for (const path of tracked) {
      if (!existsSync(join(top, path))) continue
      mkdirSync(dirname(join(copy, path)), { recursive: true })
      copyFileSync(join(top, path), join(copy, path))
    }
    for (const dir of new Set(['', projectFromTop, rootFromTop, ...config.stacks.map(({ root }) => join(projectFromTop, root))])) {
      const modules = join(top, dir, 'node_modules')
      if (existsSync(modules) && !existsSync(join(copy, dir, 'node_modules'))) symlinkSync(modules, join(copy, dir, 'node_modules'), 'dir')
    }
    const reportFile = join(copy, '.red-proof-junit.xml')
    const reportsIn = stack.reports && join(copy, rootFromTop)
    const writesReport = [...stack.run, ...Object.values(stack.env ?? {})].some((word) => word.includes('{report}'))
    const reported = writesReport || Boolean(reportsIn)
    // One pass with a replacer, so a placeholder or a $ inside the name or the mutation is written as given.
    // A " > " between names matches a space too: Vitest 5 joins a describe block and its test with
    // " > ", Node and Vitest before 5 with a space.
    const titles = name.split(' > ').map(escapeRegex)
    // Playwright matches the project, the file, the describe blocks and the test, each followed by its tags, joined by spaces.
    const tags = '(?: @\\S+)*'
    const fill = { '{testPattern}': `^${titles.join('(?: > | )')}$`, '{testTitle}': `(?:^| )${titles.join(`${tags}(?: > | )`)}${tags}$`, '{test}': name, '{report}': reportFile }
    const filled = (word) => word.replace(/\{testPattern\}|\{testTitle\}|\{test\}|\{report\}/g, (placeholder) => fill[placeholder])
    const words = stack.run.map(filled)
    const out = resolve(projectDir, git(projectDir, 'rev-parse', '--git-path', 'skrymer-ai/red'))
    mkdirSync(out, { recursive: true })
    const logPath = join(out, `${label}.log`)
    const log = openSync(logPath, 'w')
    // A runner started inside another, as this script's tests start it, would skip its files, and
    // pnpm's check before a run would install through the linked node_modules.
    const { NODE_TEST_CONTEXT, ...rest } = process.env
    const own = Object.entries(stack.env ?? {}).map(([key, value]) => [key, filled(value)])
    const env = { ...rest, pnpm_config_verify_deps_before_run: 'false', ...Object.fromEntries(own) }
    const reportFiles = () => [...(writesReport && existsSync(reportFile) ? [reportFile] : []), ...(reportsIn ? reportsUnder(reportsIn, stack.reports) : [])]
    const runTest = () => {
      rmSync(reportFile, { force: true })
      for (const file of reportsIn ? reportsUnder(reportsIn, stack.reports) : []) rmSync(file, { force: true })
      writeSync(log, `$ ${[...own.map((pair) => pair.join('=')), ...words].join(' ')}\n`)
      const result = spawnSync(words[0], words.slice(1), { cwd: join(copy, rootFromTop), env, stdio: ['ignore', log, log] })
      writeSync(log, `exit: ${result.error?.message ?? result.status ?? result.signal}\n`)
      const files = reported ? reportFiles() : []
      return { ...result, files, cases: reported ? casesNamed(name, files, { byClass: stack.name?.byClass === true }) : null }
    }
    const noReport = `the runner wrote no JUnit report${writesReport ? ` to ${reportFile}` : ''}${reportsIn ? ` under ${stack.reports}` : ''}`
    try {
      writeSync(log, `HEAD: ${git(top, 'rev-parse', 'HEAD')}\ngit status:\n${git(top, 'status', '--short') || '(clean)'}\nwithout the mutation:\n`)
      const green = runTest()
      if (green.error) throw new Stop(`the test command could not start (${green.error.message}). Log: ${logPath}`)
      if (green.signal) throw new Stop(`the run without the mutation was killed by ${green.signal}. Log: ${logPath}`)
      // How the stack names a test, so a LEDGER row for an unfound name says what the ledger should have written.
      const others = (config.runners ?? []).filter(({ label }) => label !== stack.label).map(({ label }) => `"${label}: ${name}"`)
      const form = `${stack.name ? ` ${stack.runner ? `The ${stack.label} runner` : 'This stack'} names a test as ${stack.name.form}.` : ''}${others.length ? ` If another runner's, name that first: ${others.join(' or ')}.` : ''}`
      // A runner that fails when no test has the name (Gradle's --tests) failed for the ledger's name, not the
      // code, unless the report holds the test: a module of a multi-module build without it fails the same way.
      if (green.status !== 0 && stack.name?.unknown && !green.cases?.length && readFileSync(logPath, 'utf8').includes(stack.name.unknown)) {
        throw unconfigured ? new Stop(`${unconfigured} Log: ${logPath}`) : new Stop(`"${test}" didn't run without the mutation: the runner found no test by that name.${form} Log: ${logPath}`, 'mutation')
      }
      if (green.status !== 0) throw new Stop(`"${test}" fails without the mutation, so its failure with it proves nothing. A dependency the branch added that the project hasn't installed fails it too. Log: ${logPath}`)
      if (reported && !green.files.length) throw new Stop(`${noReport}, so it can't say which tests ran. Check the command's report option. Log: ${logPath}`)
      if (green.cases?.length === 0 && unconfigured) throw new Stop(`${unconfigured} Log: ${logPath}`)
      if (green.cases?.length === 0) throw new Stop(`"${test}" didn't run without the mutation: no test by that name is in the report.${form} Log: ${logPath}`, 'mutation')
      writeFileSync(join(copy, inTop), source.replace(find, () => replace))
      writeSync(log, `mutation: ${file}: "${find}" → "${replace}"\n`)
      const red = runTest()
      if (red.error) throw new Stop(`the run against the mutant could not start (${red.error.message}), so it proves nothing. Log: ${logPath}`)
      if (red.signal) throw new Stop(`the run against the mutant was killed by ${red.signal}, so it proves nothing. Log: ${logPath}`)
      if (red.status === 0) throw new Stop(`"${test}" passes with the mutation applied, so it doesn't pin ${pinned}. Log: ${logPath}`, 'green')
      if (red.cases?.length === 0) {
        throw new Stop(`"${test}" never ran against the mutant: the run failed before it (a compile error or a test file that didn't load), so it proves nothing. Log: ${logPath}`, 'mutation')
      }
      if (red.cases && !red.cases.some(({ failed }) => failed)) throw new Stop(`"${test}" passed against the mutant, though the run failed for another reason, so it doesn't pin ${pinned}. Log: ${logPath}`, 'green')
      // Only a proof ends its log so: pack-lint takes a log without this line for a run that proved nothing.
      writeSync(log, `red: ${test}\n`)
      recordRed(logPath)
      const note = reported ? '' : `note: the test command writes no JUnit report, so this red can't be confirmed as "${test}" failing rather than the run failing before it.\n`
      if (!quiet) process.stdout.write(`${note}red: "${test}" fails against the mutant.\n`)
      return { logPath, note }
    } finally {
      closeSync(log)
    }
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}

/** The JUnit XML files in every [reports] folder under [dir], such as each Gradle module's `build/test-results/test`. */
function reportsUnder(dir, reports) {
  if (!existsSync(dir)) return []
  const suffix = `${reports.replace(/\/+$/, '')}/`
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith('.xml') && !path.includes('node_modules') && `/${dirname(path)}/`.endsWith(`/${suffix}`))
    .map((path) => join(dir, path))
}

/**
 * A name as runners spell it, compared loosely: no parameter list or case index after a JUnit
 * method (`total(int)[1]`), describe blocks joined by spaces, as by Vitest's " > " or Playwright's " › ".
 */
const loose = (name) => name.replace(/\([^()]*\)(?:\[\d+\])?$/, '').replace(/\s*[>›]\s*/g, ' ').trim()

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** [text] with XML's entities read, twice over, since Node's reporter escapes some twice. */
const unescapeXml = (text) => [1, 2].reduce((out) => out.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) => XML_ENTITIES[entity]), text)

/** A start or end tag; a quoted attribute may hold `>`. */
const TAG = /<(\/?)(testsuite|testcase|failure|error|skipped)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g

/** The case names Gradle reports for a class whose set-up failed rather than for one of its tests. */
const CLASS_FAILURES = new Set(['initializationError', 'classMethod', 'executionError'])

/**
 * The test cases in the JUnit [files] that [test] names (see `casesIn`): by its name, its class,
 * its class and name together, or its enclosing suites and name, as `--tests CartTest`, a full
 * Vitest name or a Node describe block gives it; a `*` in [test] matches any run of characters.
 * A skipped case didn't run, so it isn't one.
 *
 * With [byClass], for a stack whose filter selects one method by class and method (Gradle's
 * `--tests`), a name no case spells takes every case of its class instead: the report names a case
 * as JUnit displays it, so a @DisplayName or a parameterised method's cases (`[1] 1`) never carry the
 * method, and Gradle 9.1's XML holds it nowhere else. The filter ran that method alone and each run
 * starts from no report, so every case of its class is that method's. The class may be named by its
 * simple name, as the filter takes it, and a nested class by a dot where the report has its `$`; a
 * whole nested class named so is its own class's cases. A case standing for the class failing to
 * start (see `CLASS_FAILURES`) is no case of the method, so a mutant that breaks the class never
 * stands in for the method's red.
 */
function casesNamed(test, files, { byClass = false } = {}) {
  const wanted = loose(test)
  const matcher = wanted.includes('*') ? new RegExp(`(?:^|\\.)${wanted.split('*').map(escapeRegex).join('.*')}$`) : null
  const names = (spelling) => (matcher ? matcher.test(spelling) : spelling === wanted || spelling.endsWith(`.${wanted}`))
  const all = casesIn(files)
  const named = all.filter(({ name, classname, suites }) => [name, classname, `${classname}.${name}`, `${classname} ${name}`, loose([...suites, name].join(' ')), loose([...suites.slice(1), name].join(' '))].some(names))
  if (named.length || !byClass || matcher || !wanted.includes('.')) return named
  const classes = [wanted, wanted.slice(0, wanted.lastIndexOf('.'))].map((name) => name.replaceAll('$', '.'))
  return all.filter(({ name, classname }) => {
    const dotted = classname.replaceAll('$', '.')
    return !CLASS_FAILURES.has(name) && classes.some((owner) => dotted === owner || dotted.endsWith(`.${owner}`))
  })
}

/** The test cases that ran in the JUnit [files], each `{ name, classname, suites, failed }`; a skipped case didn't run, so it isn't one. */
function casesIn(files) {
  const cases = []
  for (const file of files) {
    const suites = []
    let current = null
    for (const [, closing, tag, attrs, selfClosing] of readFileSync(file, 'utf8').matchAll(TAG)) {
      const attr = (key) => unescapeXml(attrs.match(new RegExp(`\\b${key}="([^"]*)"`))?.[1] ?? '')
      if (tag === 'testsuite') {
        if (closing) suites.pop()
        else if (!selfClosing) suites.push(attr('name'))
      } else if (tag === 'testcase') {
        if (closing) {
          const { skipped, ...ran } = current ?? { skipped: true }
          if (!skipped) cases.push(ran)
          current = null
          continue
        }
        current = { name: loose(attr('name')), classname: attr('classname'), suites: [...suites], failed: false, skipped: false }
        if (selfClosing) {
          const { skipped, ...ran } = current
          cases.push(ran)
          current = null
        }
      } else if (current && !closing) {
        if (tag === 'skipped') current.skipped = true
        else current.failed = true
      }
    }
  }
  return cases
}

function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0) throw new Stop(`git ${args[0]}: ${run.stderr.trim().split('\n').at(-1)}`)
  return run.stdout.replace(/\n$/, '')
}

if (process.argv[1] === SCRIPT) {
  main(process.argv.slice(2), process.cwd()).catch((error) => {
    process.stdout.write(error instanceof Stop ? `STOP: ${error.message}\n` : `red-proof failed: ${error.stack}\n`)
    process.exitCode = 1
  })
}
