#!/usr/bin/env node
/**
 * Proves a fix is pinned: applies the mutation that undoes it to a throwaway copy of the
 * project, runs the named test there, and records the red the resolutions pack cites. The
 * source tree is never touched.
 *
 *   node red-proof.mjs <label> --file <path> --find <text> --replace <text> --test <name>
 *
 * The mutation replaces text that is in the file exactly once. The test runs through the `test`
 * command of the stack whose root holds the file, with `{test}` standing for the name and
 * `{testPattern}` for a regex matching that name exactly, for a runner that reads the name as a
 * pattern. Vitest and Jest match it against the full name, describe blocks and all, so a test
 * inside one is named in full (`cart total handles zero`). The test must pass on the copy first, so a runner that is
 * missing or a test that fails anyway can't stand in for the red. A run with the mutation
 * where the test fails is the red: its log, with the HEAD and `git status` it ran on, goes to
 * `skrymer-ai/red/<label>.log` in the repo's git dir, and the script prints the FIXED cell that
 * cites it. A test that passes with the mutation applied doesn't pin the fix, and the run fails.
 *
 * A failing exit alone isn't the red: a compile error, a test file that doesn't load, or a run
 * killed by a signal fails too, without the test running. So the runner's JUnit report says which
 * tests ran: a command writes it to `{report}` (Vitest's `--outputFile.junit`, Node's
 * `--test-reporter-destination`), or a pack names the folder its runner writes reports to as
 * `testReports` (Gradle's `build/test-results/test`). The named test must run and pass without the
 * mutation, and run and fail with it. A command with neither can't confirm it, and says so.
 *
 * The copy holds what git tracks and what it would track, and links each `node_modules` in the
 * project root and the stack root, so a JavaScript stack's tests can run without a reinstall.
 */

import { spawnSync } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { escapeRegex, loadConfig } from './config.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const PLUGIN_ROOT = join(dirname(SCRIPT), '..')

class Stop extends Error {}

async function main(argv, projectDir) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { file: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' }, test: { type: 'string' } },
  })
  const { file, find, replace, test } = values
  if (positionals.length !== 1 || [file, find, replace, test].includes(undefined)) {
    throw new Stop('usage: red-proof.mjs <label> --file <path> --find <text> --replace <text> --test <name>')
  }
  const [label] = positionals
  if (!/^[\w.-]+$/.test(label)) throw new Stop(`"${label}" is not a label: use letters, digits, dots and dashes, such as CR-1.`)
  const { config, errors } = await loadConfig(projectDir, PLUGIN_ROOT)
  if (errors) throw new Stop(`the project config has errors:\n${errors.map((error) => `  ${error}`).join('\n')}`)
  const stack = (config?.test ?? []).filter(({ root }) => !root || file.startsWith(`${root}/`)).sort((a, b) => b.root.length - a.root.length)[0]
  if (!stack) throw new Stop(`no stack whose root holds ${file} has a test command. A pack's \`test\`, or a stack's own, names one.`)
  const source = readFileSync(resolve(projectDir, file), 'utf8')
  const times = source.split(find).length - 1
  if (times !== 1) throw new Stop(`"${find}" is in ${file} ${times} times; a mutation replaces text that is there exactly once.`)

  const top = git(projectDir, 'rev-parse', '--show-toplevel')
  // The stack root as the repo's top sees it, for a project in a folder of its repo.
  const rootFromTop = join(relative(realpathSync(top), realpathSync(projectDir)), stack.root)
  const copy = mkdtempSync(join(tmpdir(), 'red-proof-'))
  try {
    for (const path of git(top, 'ls-files', '-co', '--exclude-standard', '-z').split('\0').filter(Boolean)) {
      if (!existsSync(join(top, path))) continue
      mkdirSync(dirname(join(copy, path)), { recursive: true })
      copyFileSync(join(top, path), join(copy, path))
    }
    for (const dir of new Set(['', relative(realpathSync(top), realpathSync(projectDir)), rootFromTop])) {
      const modules = join(top, dir, 'node_modules')
      if (existsSync(modules) && !existsSync(join(copy, dir, 'node_modules'))) symlinkSync(modules, join(copy, dir, 'node_modules'), 'dir')
    }
    const inTop = relative(realpathSync(top), realpathSync(resolve(projectDir, file)))
    const reportFile = join(copy, '.red-proof-junit.xml')
    const reportsIn = stack.reports && join(copy, rootFromTop)
    const writesReport = stack.run.some((word) => word.includes('{report}'))
    const reported = writesReport || Boolean(reportsIn)
    // One pass with a replacer, so a placeholder or a $ inside the name or the mutation is written as given.
    const fill = { '{testPattern}': `^${escapeRegex(test)}$`, '{test}': test, '{report}': reportFile }
    const words = stack.run.map((word) => word.replace(/\{testPattern\}|\{test\}|\{report\}/g, (placeholder) => fill[placeholder]))
    const out = resolve(top, git(projectDir, 'rev-parse', '--git-path', 'skrymer-ai/red'))
    mkdirSync(out, { recursive: true })
    const logPath = join(out, `${label}.log`)
    const log = openSync(logPath, 'w')
    // A runner started inside another, as this script's tests start it, would skip its files.
    const { NODE_TEST_CONTEXT, ...env } = process.env
    const reportFiles = () => [...(writesReport && existsSync(reportFile) ? [reportFile] : []), ...(reportsIn ? reportsUnder(reportsIn, stack.reports) : [])]
    const runTest = () => {
      rmSync(reportFile, { force: true })
      for (const file of reportsIn ? reportsUnder(reportsIn, stack.reports) : []) rmSync(file, { force: true })
      writeSync(log, `$ ${words.join(' ')}\n`)
      const result = spawnSync(words[0], words.slice(1), { cwd: join(copy, rootFromTop), env, stdio: ['ignore', log, log] })
      writeSync(log, `exit: ${result.error?.message ?? result.status ?? result.signal}\n`)
      const files = reported ? reportFiles() : []
      return { ...result, files, cases: reported ? casesNamed(test, files) : null }
    }
    const noReport = `the runner wrote no JUnit report${writesReport ? ` to ${reportFile}` : ''}${reportsIn ? ` under ${stack.reports}` : ''}`
    try {
      writeSync(log, `HEAD: ${git(top, 'rev-parse', 'HEAD')}\ngit status:\n${git(top, 'status', '--short') || '(clean)'}\nwithout the mutation:\n`)
      const green = runTest()
      if (green.error) throw new Stop(`the test command could not start (${green.error.message}). Log: ${logPath}`)
      if (green.signal) throw new Stop(`the run without the mutation was killed by ${green.signal}. Log: ${logPath}`)
      if (green.status !== 0) throw new Stop(`"${test}" fails without the mutation, so its failure with it proves nothing. Log: ${logPath}`)
      if (reported && !green.files.length) throw new Stop(`${noReport}, so it can't say which tests ran. Check the command's report option. Log: ${logPath}`)
      if (green.cases?.length === 0) throw new Stop(`"${test}" didn't run without the mutation: no test by that name is in the report. Log: ${logPath}`)
      writeFileSync(join(copy, inTop), source.replace(find, () => replace))
      writeSync(log, `mutation: ${file}: "${find}" → "${replace}"\n`)
      const red = runTest()
      if (red.error) throw new Stop(`the run against the mutant could not start (${red.error.message}), so it proves nothing. Log: ${logPath}`)
      if (red.signal) throw new Stop(`the run against the mutant was killed by ${red.signal}, so it proves nothing. Log: ${logPath}`)
      if (red.status === 0) throw new Stop(`"${test}" passes with the mutation applied, so it doesn't pin the fix. Log: ${logPath}`)
      if (red.cases?.length === 0) {
        throw new Stop(`"${test}" never ran against the mutant: the run failed before it (a compile error or a test file that didn't load), so it proves nothing. Log: ${logPath}`)
      }
      if (red.cases && !red.cases.some(({ failed }) => failed)) throw new Stop(`"${test}" passed against the mutant, though the run failed for another reason, so it proves nothing. Log: ${logPath}`)
      const note = reported ? '' : `note: the test command writes no JUnit report, so this red can't be confirmed as "${test}" failing rather than the run failing before it.\n`
      process.stdout.write(`${note}red: "${test}" fails against the mutant.\nFIXED: ${test} — red ${logPath}\n`)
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
 * method (`total(int)[1]`), describe blocks joined by spaces.
 */
const loose = (name) => name.replace(/\([^()]*\)(?:\[\d+\])?$/, '').replace(/\s*>\s*/g, ' ').trim()

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** [text] with XML's entities read, twice over, since Node's reporter escapes some twice. */
const unescapeXml = (text) => [1, 2].reduce((out) => out.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) => XML_ENTITIES[entity]), text)

/** A start or end tag; a quoted attribute may hold `>`. */
const TAG = /<(\/?)(testsuite|testcase|failure|error|skipped)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g

/**
 * The test cases in the JUnit [files] that [test] names, each `{ failed }`: by its name, its class,
 * its class and name together, or its enclosing suites and name, as `--tests CartTest`, a full
 * Vitest name or a Node describe block gives it; a `*` in [test] matches any run of characters.
 * A skipped case didn't run, so it isn't one.
 */
function casesNamed(test, files) {
  const wanted = loose(test)
  const matcher = wanted.includes('*') ? new RegExp(`(?:^|\\.)${wanted.split('*').map(escapeRegex).join('.*')}$`) : null
  const names = (spelling) => (matcher ? matcher.test(spelling) : spelling === wanted || spelling.endsWith(`.${wanted}`))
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
          if (current?.named && !current.skipped) cases.push({ failed: current.failed })
          current = null
          continue
        }
        const [name, classname] = [loose(attr('name')), attr('classname')]
        const named = [name, classname, `${classname}.${name}`, `${classname} ${name}`, loose([...suites, name].join(' ')), loose([...suites.slice(1), name].join(' '))].some(names)
        current = { named, failed: false, skipped: false }
        if (selfClosing) {
          if (named) cases.push({ failed: false })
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
