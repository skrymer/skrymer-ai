#!/usr/bin/env node
/**
 * The verify results file, written one row at a time and checked for completeness by code, so
 * a walk-through that leaves an acceptance criterion out cannot pass it over in its prose
 * (ADR 0011). A pack's verify skill drives its own platform and records what it found here.
 *
 *   node verify-result.mjs head <issue>
 *       stamps the code the walk-through runs on: HEAD's commit and a hash of the uncommitted
 *       diff, untracked files included. Stamped again on changed code, it keeps the rows walked at
 *       a commit, which `check` then calls stale until each is walked again or carried, since a
 *       result stands for the code that ships; rows walked on uncommitted code are dropped, since
 *       nothing can show what changed after them. It notes whose walk it is:
 *       the pack named by SKRYMER_AI_VERIFY_PACK, which each pack's verify entrypoint sets, else
 *       every pack with a verify stack. Those walks' packs give the issue its targets: a desktop
 *       walk records at the window, a browser walk at the web-e2e stacks' targets, and an issue
 *       both walk needs a row at each (ADR 0041).
 *   node verify-result.mjs record <AC> <target> <status> [--screenshot <file>] [--note <text>]
 *       one row, `AC-<issue>.<n><TAB>target<TAB>status<TAB>screenshot<TAB>note`. The status is
 *       pass, fail, blocked or not-visible; a pass or fail needs a screenshot, which is copied
 *       beside the results, and anything but a pass needs a note. A not-visible AC is recorded
 *       with `-` for its target and no screenshot, and is written as a row at each of the walk's
 *       own targets. A row replaces the AC's earlier row at that target; within one walk's
 *       targets, its not-visible rows and a walked one replace each other. Another walk's rows,
 *       at its own targets, stay.
 *   node verify-result.mjs charter <issue> "explore <area> with <attack> to discover <risk>"
 *       registers an exploratory charter, which the break-it tester derives from the diff, and
 *       prints its key, `EX-<issue>.<n>`. A charter's row is recorded like an AC's, at the target
 *       it was driven at, with a screenshot as an AC's is, never not-visible, and always with a
 *       note naming what was tried.
 *   node verify-result.mjs carry <AC|EX> --note "<why no change since reaches it>" [--decision D-<n>] [--ruling "<the user's words>" --issue <file>]
 *       keeps a stale pass, or a not-visible AC, for the code as it is now, with the reason and the
 *       commit it was walked at in its note, for the verdict auditor to judge. A charter's fail is kept
 *       too once it is settled: by a decision the sign-off logged (decisions.mjs), or by the user's ruling, whose words the
 *       issue's text holds. A failed AC, a blocked result and a fail nobody settled are walked again.
 *   node verify-result.mjs charters <issue>
 *       lists the charters for the tester that drives them, and fails while one has no row. It gives no
 *       result, of a charter or an AC, as the tester judges without them.
 *   node verify-result.mjs check <issue> [--explore] [--issue <file>]
 *       reads the issue's ACs through gh, or from the local tracker's issue file, and fails unless every one has a row at every target
 *       of the walks that stamped head, or a not-visible row, all on the code head stamped, docs and tests aside. It
 *       names each stale row with the files changed since. With --explore it
 *       also fails unless at least one charter was registered and each has a row at one of those targets, and none elsewhere. It drops the results of an AC
 *       whose text changed since the last check or that is gone, as they are of another criterion.
 *
 * The rows, screenshots and head sit in the repo's git dir under `skrymer-ai/verify/<issue>/`.
 */

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { decisionsFile, OUTCOME, OVERTURNED, readDecisions } from './decisions.mjs'
import { agentsOwnIn, byIssue, criteriaIn, flat, forged, trusted } from './issue-text.mjs'
import { codeNow, saveCarry, treeOf } from './sign-off-state.mjs'
import { git, runAsScript, Stop, verifyConfig, verifyDir, withLock, writeFileAtomic } from './verify-common.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const STATUSES = ['pass', 'fail', 'blocked', 'not-visible']
const RESULTS = 'results.tsv'
const CHARTERS = 'charters.tsv'
const CRITERIA = 'criteria.json'
const CHARTER_FORM = /^explore\s+\S.*\swith\s+\S.*\sto discover\s+\S.*$/i
const HEAD = 'head'
const WALKS = 'walks'
const KEY = /^(AC|EX)-(\d+)\.[1-9]\d*$/
const SHOWN_FILES = 5

/**
 * What never ships, so no walk can see it change, wherever it sits: a glossary, an ADR and a test. A test's helpers,
 * config and dependencies are left in, since an app may be run with them.
 */
const UNSHIPPED = /(?:^|\/)(?:CONTEXT\.md$|docs\/adr\/[^/]+\.md$|__tests__\/|src\/[^/]*[tT]est[^/]*\/(?:.*\/)?[^/]*(?:Tests?|IT|Spec)\.(?:kt|java)$)|\.(?:test|spec)\.[cm]?[jt]sx?$|\.snap$/

/** The roots of [config]'s stacks, which say what is code and what a doc. */
const rootsOf = (config) => (config.stacks.length ? config.stacks.map(({ root }) => root) : [''])

/** The commit a head [stamp] names when nothing was uncommitted, or null. */
const cleanCommit = (stamp) => /^commit (\S+)\ndiff clean\n$/.exec(stamp)?.[1] ?? null

/**
 * Whether a row stands for the code in the working tree now: it was walked at a commit holding the
 * same code, docs and tests aside, by the project's stack [roots], or on this very uncommitted state.
 */
function freshness(projectDir, roots) {
  let now
  let stamp
  const known = new Map()
  const holdsNow = (at) => {
    try {
      return now.includes(treeOf(projectDir, at, roots, UNSHIPPED))
    } catch {
      // A commit pruned since, as after an amend, shows nothing.
      return false
    }
  }
  return ({ at }) => {
    stamp ??= stampOf(projectDir)
    if (at === idOf(stamp)) return true
    if (!/^[0-9a-f]{40,64}$/.test(at)) return false
    now ??= codeNow(projectDir, roots, UNSHIPPED).trees
    if (!known.has(at)) known.set(at, holdsNow(at))
    return known.get(at)
  }
}

/** What a row records of the code it was walked on: the commit, or the whole state's hash when something was uncommitted. */
const idOf = (stamp) => cleanCommit(stamp) ?? `dirty:${createHash('sha256').update(stamp).digest('hex')}`

async function main(argv, projectDir) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { screenshot: { type: 'string' }, note: { type: 'string' }, explore: { type: 'boolean' }, issue: { type: 'string' }, decision: { type: 'string' }, ruling: { type: 'string' } } })
  const [command, ...args] = positionals
  const pack = process.env.SKRYMER_AI_VERIFY_PACK?.trim() || undefined
  const config = await verifyConfig(projectDir, pack)
  // The walks that stamped the issue's head name its targets: those of their packs' verify stacks.
  const targets = (issue) => targetsOf(config, walksOf(verifyDir(projectDir, issue)))
  // This walk's own targets, the only ones it records at.
  const own = pack ? Object.keys(config.targets) : targetsOf(config, walkingPacks(config))
  if (command === 'head' && args.length === 1) return locked(projectDir, issueOf(args[0]), () => head(projectDir, args[0], pack ? [pack] : walkingPacks(config)))
  if (command === 'charter' && args.length === 2) return locked(projectDir, issueOf(args[0]), () => charter(projectDir, args[0], args[1], freshness(projectDir, rootsOf(config))))
  if (command === 'record' && args.length === 3) return locked(projectDir, /^(?:AC|EX)-(\d+)\./.exec(args[0])?.[1], () => record(projectDir, own, args, values, freshness(projectDir, rootsOf(config))))
  if (command === 'carry' && args.length === 1) return locked(projectDir, KEY.exec(args[0])?.[2], () => carry(projectDir, args[0], values, freshness(projectDir, rootsOf(config))))
  if (command === 'charters' && args.length === 1) return listCharters(projectDir, issueOf(args[0]), freshness(projectDir, rootsOf(config)))
  if (command === 'check' && args.length === 1) return locked(projectDir, issueOf(args[0]), () => check(projectDir, targets(args[0]), args[0], config.tracker, values, freshness(projectDir, rootsOf(config))))
  throw new Stop('usage: verify-result.mjs head <issue> | charter <issue> <charter> | record <AC|EX> <target> <status> [--screenshot <file>] [--note <text>] | carry <AC|EX> --note <why> [--decision D-<n>] [--ruling <words> --issue <file>] | charters <issue> | check <issue> [--explore] [--issue <file>]')
}

/**
 * Runs [fn] holding [issue]'s lock, so two walks recording at once, a desktop and a browser walk
 * or a walk and its break-it tester, don't lose each other's rows in a read-modify-write. The lock
 * sits beside the issue's folder, which a head on changed code empties. No issue, no lock: the
 * command stops on its key.
 */
function locked(projectDir, issue, fn) {
  if (!issue) return fn()
  const dir = verifyDir(projectDir, issue)
  mkdirSync(dirname(dir), { recursive: true })
  return withLock(dir, fn)
}

function issueOf(arg) {
  if (!/^\d+$/.test(arg)) throw new Stop(`"${arg}" is not an issue number.`)
  return arg
}

/** The packs whose walk this is when no pack's verify entrypoint says so: every pack with a verify stack. */
const walkingPacks = (config) => [...new Set(config.verify.map((stack) => stack.pack))]

/** The targets of [packs]' verify stacks, in config order. */
const targetsOf = (config, packs) => [...new Set(config.verify.filter((stack) => packs.includes(stack.pack)).flatMap((stack) => Object.keys(stack.targets)))]

/** The packs whose walks stamped the head in [dir]. */
const walksOf = (dir) => (existsSync(join(dir, WALKS)) ? readFileSync(join(dir, WALKS), 'utf8').split('\n').filter(Boolean) : [])

function head(projectDir, issue, packs) {
  const dir = verifyDir(projectDir, issue)
  const stamp = stampOf(projectDir)
  const previous = existsSync(join(dir, HEAD)) && readFileSync(join(dir, HEAD), 'utf8')
  const lines = []
  if (previous && previous !== stamp) {
    const rows = rowsOf(dir)
    const kept = rows.filter(({ at }) => !at.startsWith('dirty:'))
    const files = new Set(kept.map(({ screenshot }) => screenshot))
    for (const file of readdirSync(dir)) if (!files.has(file) && !(kept.length && [CHARTERS, WALKS, CRITERIA].includes(file))) rmSync(join(dir, file), { force: true })
    if (kept.length) writeRows(dir, kept)
    if (rows.length > kept.length) lines.push(`dropped ${count(rows.length - kept.length, 'row')} walked on uncommitted code`)
    if (kept.length) lines.push(`kept ${count(kept.length, 'row')} walked at an earlier commit: check names each that is stale`)
  }
  mkdirSync(dir, { recursive: true })
  writeFileAtomic(join(dir, HEAD), stamp)
  writeFileAtomic(join(dir, WALKS), [...new Set([...walksOf(dir), ...packs])].map((pack) => `${pack}\n`).join(''))
  lines.push(`head for issue ${issue}: ${stamp.trim().replace('\n', ', ')}`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

/**
 * `commit <sha>\ndiff <sha256>\n`: HEAD and a hash of everything uncommitted, untracked files
 * included, staged through a scratch index so the real one is left alone. `diff clean` when
 * nothing is. The scratch index is read from HEAD's tree rather than copied from the real one:
 * a copy carries the real index's cached file stats under a newer mtime, which defeats git's
 * racy-clean check, so an edit that keeps a file's size within the same timestamp went unseen.
 */
function stampOf(projectDir) {
  const top = git(projectDir, ['rev-parse', '--show-toplevel']).trim()
  const commit = git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).trim()
  const scratch = mkdtempSync(join(tmpdir(), 'verify-index-'))
  try {
    const index = join(scratch, 'index')
    if (commit) git(top, ['read-tree', 'HEAD'], { GIT_INDEX_FILE: index })
    git(top, ['add', '-A'], { GIT_INDEX_FILE: index })
    const diff = git(top, ['diff', '--cached', '--binary', '--no-color', 'HEAD'], { GIT_INDEX_FILE: index })
    return `commit ${commit}\ndiff ${diff ? createHash('sha256').update(diff).digest('hex') : 'clean'}\n`
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * The [issue]'s charters, `{ key, text, rows, current }`: the results of each, and whether they all
 * stand for the code as it is now, by the project's stack [roots], as after a commit of docs alone.
 */
export function exploredCharters(projectDir, issue, roots) {
  const dir = verifyDir(projectDir, issue)
  if (!existsSync(join(dir, HEAD))) return []
  const fresh = freshness(projectDir, roots)
  const rows = rowsOf(dir)
  return chartersOf(dir).map((each) => {
    const mine = rows.filter(({ ac }) => ac === each.key)
    return { ...each, rows: mine, current: mine.every(fresh) }
  })
}

/** Stops unless head is stamped for [issue] on the code as it stands, by [fresh]: a commit of docs or tests since needs no new stamp. */
function requireHead(dir, issue, fresh) {
  if (!existsSync(join(dir, HEAD))) throw new Stop(`no head for issue ${issue}. Stamp the code the walk-through runs on first: node ${SCRIPT} head ${issue}`)
  if (!fresh({ at: idOf(readFileSync(join(dir, HEAD), 'utf8')) })) {
    throw new Stop(`the code changed since head was stamped for issue ${issue}, so a result would stand for other code. Stamp it again: node ${SCRIPT} head ${issue}`)
  }
}

function charter(projectDir, issue, text, fresh) {
  if (!CHARTER_FORM.test(text) || /[\t\r\n]/.test(text)) throw new Stop('a charter reads "explore <area> with <attack> to discover <risk>", on one line.')
  const dir = verifyDir(projectDir, issue)
  requireHead(dir, issue, fresh)
  const key = `EX-${issue}.${chartersOf(dir).length + 1}`
  writeFileAtomic(join(dir, CHARTERS), `${chartersOf(dir).map((c) => `${c.key}\t${c.text}\n`).join('')}${key}\t${text.trim()}\n`)
  process.stdout.write(`${key}  ${text.trim()}\n`)
}

function record(projectDir, targets, [ac, target, status], { screenshot, note = '' }, fresh) {
  const [, kind, issue] = KEY.exec(ac) ?? []
  if (!issue) throw new Stop(`"${ac}" is not an AC key such as AC-8.1, or a charter key such as EX-8.1.`)
  const dir = verifyDir(projectDir, issue)
  requireHead(dir, issue, fresh)
  if (!STATUSES.includes(status)) throw new Stop(`"${status}" is not a status. Statuses: ${STATUSES.join(', ')}.`)
  if (/[\t\r\n]/.test(note)) throw new Stop('a note is one line without tabs.')
  if (kind === 'EX') {
    if (status === 'not-visible') throw new Stop('a charter is driven at a target, so it is never not-visible.')
    if (!note.trim()) throw new Stop('a charter row needs a --note naming what was tried, the values included.')
    if (!chartersOf(dir).some((c) => c.key === ac)) {
      throw new Stop(`there is no charter ${ac} for issue ${issue}. Register it first: charter ${issue} "explore <area> with <attack> to discover <risk>".`)
    }
  }
  if (status !== 'pass' && !note.trim()) throw new Stop(`a ${status} needs a --note saying why.`)
  if (status === 'not-visible') {
    if (target !== '-') throw new Stop('a not-visible AC has - for its target: it is not walked at any.')
    if (screenshot !== undefined) throw new Stop('a not-visible AC has no screenshot.')
  } else {
    if (!targets.includes(target)) throw new Stop(`there is no target "${target}". Targets: ${targets.join(', ')}.`)
    if (screenshot === undefined && status !== 'blocked') throw new Stop(`a ${status} needs a --screenshot of what the walk-through saw.`)
    if (screenshot !== undefined && !existsSync(resolve(projectDir, screenshot))) throw new Stop(`no screenshot at ${screenshot}.`)
  }

  const shot = screenshot === undefined ? '-' : `${ac}-${target}${extname(screenshot)}`
  if (shot !== '-' && resolve(projectDir, screenshot) !== join(dir, shot)) copyFileSync(resolve(projectDir, screenshot), join(dir, shot))
  const at = idOf(readFileSync(join(dir, HEAD), 'utf8'))
  // A not-visible AC is so at each of this walk's targets, and replaces its rows there; a walked
  // row replaces the AC's row at its target, and its not-visible rows at this walk's others. Another
  // walk's rows, at its own targets, stay.
  const added = status === 'not-visible' ? targets.map((each) => ({ ac, target: each, status, screenshot: '-', note: note.trim(), at })) : [{ ac, target, status, screenshot: shot, note: note.trim(), at }]
  const replaced = (row) => row.ac === ac && (row.target === target || (targets.includes(row.target) && (row.status === 'not-visible' || status === 'not-visible')))
  const all = rowsOf(dir)
  const kept = all.filter((row) => !replaced(row))
  for (const row of all.filter(replaced)) {
    if (row.screenshot !== '-' && row.screenshot !== shot) rmSync(join(dir, row.screenshot), { force: true })
  }
  const rows = [...kept, ...added]
  writeRows(dir, rows)
  const last = lastCriteria(dir)
  if (last.texts.length) writeFileAtomic(join(dir, CRITERIA), JSON.stringify({ ...last, renewed: [...last.renewed, ...added.map((row) => `${row.ac} ${row.target}`)] }))
  process.stdout.write(`recorded ${ac} ${target} ${status}\n`)
}

const writeRows = (dir, rows) => writeFileAtomic(join(dir, RESULTS), rows.map((row) => `${[row.ac, row.target, row.status, row.screenshot, row.note, row.at].join('\t')}\n`).join(''))

/** Marks [ac]'s stale rows as standing for the code now, [note] saying why, unless one of them has to be walked again; a fail needs what [settles] it. */
function carry(projectDir, ac, { note = '', ...settles }, fresh) {
  const issue = KEY.exec(ac)?.[2]
  if (!issue) throw new Stop(`"${ac}" is not an AC key such as AC-8.1, or a charter key such as EX-8.1.`)
  const dir = verifyDir(projectDir, issue)
  requireHead(dir, issue, fresh)
  if (!note.trim() || /[\t\r\n]/.test(note)) throw new Stop('carry needs a --note, one line without tabs, saying why no change since the walk reaches it.')
  const rows = rowsOf(dir)
  const stale = rows.filter((row) => row.ac === ac && !fresh(row))
  if (!stale.length) throw new Stop(`${ac} has no stale row to carry.`)
  const failed = stale.find(({ status }) => !['pass', 'not-visible'].includes(status))
  const blocked = stale.find(({ status }) => status === 'blocked')
  if (blocked || (failed && ac.startsWith('AC-'))) throw new Stop(`${ac} is recorded as ${(blocked ?? failed).status} at ${(blocked ?? failed).target}. Only a pass is carried: walk it again${blocked ? '' : ', once it is fixed'}.`)
  const settled = failed ? `settled by ${settlement(projectDir, `${ac} is recorded as fail at ${failed.target}`, settles)}; ` : ''
  const at = idOf(readFileSync(join(dir, HEAD), 'utf8'))
  writeRows(dir, rows.map((row) => (stale.includes(row) ? { ...row, at, note: carriedNote(row, `${row.status === 'fail' ? settled : ''}${note.trim()}`) } : row)))
  saveCarry(projectDir, ac)
  process.stdout.write(`carried ${ac} at ${stale.map(({ target }) => target).join(', ')}\n`)
}

/**
 * What settles a charter's fail, for its note: the logged [decision], the user's [ruling] in the [issue] file, or both.
 * Stops, saying [what] is recorded, when neither is given, the decision isn't logged or no longer stands, or the issue doesn't state the words.
 */
function settlement(projectDir, what, { decision, ruling, issue }) {
  if (!decision && !ruling) throw new Stop(`${what}, and nothing says it was settled. Name the logged decision that settled it (--decision D-<n>), or quote the user's ruling (--ruling "<their words>" --issue <the issue's saved text>). A fail nobody settled is fixed, then walked again.`)
  if (decision) {
    const path = decisionsFile(projectDir)
    const entry = path && readDecisions(path)?.find(({ id }) => id === decision)
    if (!entry) throw new Stop(`${what}, and "${decision}" is no decision ${path ?? 'this branch'} holds. Log it with decisions.mjs write, so the user can review it, or walk it again.`)
    if (entry.fields[OUTCOME] === OVERTURNED) throw new Stop(`${what}, and the user overturned ${decision}, so it settles nothing. Do what they asked for, then walk it again.`)
  }
  if (ruling) {
    if (!issue) throw new Stop(`a ruling is checked against the issue's text: give its saved file too, --issue <file>.`)
    if (!existsSync(resolve(projectDir, issue))) throw new Stop(`no issue at ${issue}.`)
    const { text } = trusted(readFileSync(resolve(projectDir, issue), 'utf8').replaceAll('\r\n', '\n'))
    if (!flat(ruling).trim() || !flat(text).includes(flat(ruling).trim())) throw new Stop(`${what}, and ${issue} does not state "${ruling}" in words of the user's. Quote theirs as the issue holds them, or, if they gave none, log it as a decision.`)
    if (agentsOwnIn(text)(ruling)) throw new Stop(`${what}, and "${ruling}" is a criterion the agent wrote itself, which is no ruling of the user's. Name the decision that added it: --decision D-<n>.`)
  }
  return [...(decision ? [decision] : []), ...(ruling ? [`the user's "${flat(ruling).trim()}"`] : [])].join(' and ')
}

/** The note of [row] carried for [why]: it names the commit it was walked at, however often it was carried since. */
const carriedNote = ({ note, at }, why) => (CARRIED.test(note) ? note.replace(/\]$/, `; then ${why}]`) : `${note} [carried from ${at.slice(0, 7)}: ${why}]`.trim())
const CARRIED = / ?\[carried from [0-9a-f]{7}: .*\]$/

/** How a row at none of the walk's [targets] reads. */
const offTarget = ({ ac, target }, targets) => `${ac} ${target}: there is no target "${target}". Targets: ${targets.join(', ')}.`

/** How a stale [row] reads: the commit it was walked at, and the files changed since. */
function staleness(projectDir, { status, at }) {
  let files
  try {
    files = git(projectDir, ['diff', '--name-only', at]).split('\n').filter((file) => file && !UNSHIPPED.test(file))
  } catch {
    return `STALE (${status} at ${at.slice(0, 7)}, a commit that is gone, so walk it again)`
  }
  const shown = files.slice(0, SHOWN_FILES).join(' ')
  return `STALE (${status} at ${at.slice(0, 7)}; ${count(files.length, 'file')} changed since: ${shown}${files.length > SHOWN_FILES ? ' …' : ''})`
}

function check(projectDir, targets, issue, tracker, { explore, issue: file }, fresh) {
  if (tracker.kind !== 'github' && file === undefined) throw new Stop(`check reads an issue's ACs through gh, and this project's tracker is ${tracker.kind}. Name the issue's file: --issue <file>.`)
  const acs = acsOf(issue, projectDir, file)
  const dir = verifyDir(projectDir, issue)
  requireHead(dir, issue, fresh)
  const lines = dropOutdated(dir, issue, acs, targets, fresh, explore)
  const all = rowsOf(dir)
  const rows = all.filter((row) => row.ac.startsWith('AC-'))
  let missing = 0
  let stale = 0
  const isStale = (row) => row && !fresh(row)
  acs.forEach((_, i) => {
    const key = `AC-${issue}.${i + 1}`
    const mine = rows.filter((row) => row.ac === key)
    const at = targets.map((target) => mine.find((r) => r.target === target))
    // Not visible at every target, for one reason, it reads as one line.
    if (at.some(isStale)) stale++
    if (!at.some(isStale) && at.every((row) => row?.status === 'not-visible') && new Set(at.map((row) => row.note)).size === 1) return lines.push(`${key}  not visible: ${at[0].note}`)
    const results = at.map((row, i) => {
      if (!row) return `${targets[i]} MISSING`
      if (isStale(row)) return `${targets[i]} ${staleness(projectDir, row)}`
      if (row.status === 'not-visible') return `${targets[i]} not visible: ${row.note}`
      return `${targets[i]} ${row.status}${row.note ? `: ${row.note}` : ''}`
    })
    if (!mine.length) results.splice(0, results.length, 'MISSING')
    if (results.some((result) => result.endsWith('MISSING'))) missing++
    lines.push(`${key}  ${results.join(', ')}`)
  })
  const strays = rows.flatMap((row) => {
    const n = Number(row.ac.split('.')[1])
    if (!row.ac.startsWith(`AC-${issue}.`) || n > acs.length) return [`${row.ac}: issue ${issue} has ${count(acs.length, 'AC')}`]
    if (!targets.includes(row.target)) return [offTarget(row, targets)]
    return []
  })
  if (missing) lines.push(`INCOMPLETE: ${missing} of ${count(acs.length, 'AC')} lack a result.`)
  if (stale) lines.push(`${STALE}: ${stale} of ${count(acs.length, 'AC')} ${stale === 1 ? 'was' : 'were'} walked on code that changed since. ${AGAIN}`)
  if (strays.length) lines.push('rows that match no AC and target:', ...strays.map((stray) => `  ${stray}`))
  if (!missing && !stale && !strays.length) lines.push(`${count(acs.length, 'AC')}, every one with a result.`)
  const unexplored = explore ? checkCharters(projectDir, issue, chartersOf(dir), all, targets, lines, isStale) : false
  process.stdout.write(`${lines.join('\n')}\n`)
  if (missing || stale || strays.length || unexplored) process.exitCode = 1
}

/**
 * Drops the rows in [dir] that are of another criterion than [acs] holds now: one whose text changed since it was
 * checked, one that is gone, and one at a target the config dropped, walked on earlier code, a charter's too when it is [explore]d.
 * Returns a line saying so, if any.
 */
function dropOutdated(dir, issue, acs, targets, fresh, explore) {
  const now = acs.map((line) => line.replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '').replace(/\s+/g, ' ').trim())
  const { texts, renewed } = lastCriteria(dir)
  const outdated = (row) => {
    const n = Number(/^AC-\d+\.(\d+)$/.exec(row.ac)?.[1]) - 1
    if (Number.isNaN(n)) return Boolean(explore) && !targets.includes(row.target) && !fresh(row)
    const reworded = texts[n] !== undefined && texts[n] !== now[n] && !renewed.includes(`${row.ac} ${row.target}`)
    return reworded || ((now[n] === undefined || !targets.includes(row.target)) && !fresh(row))
  }
  const rows = rowsOf(dir)
  const dropped = rows.filter(outdated)
  if (dropped.length && texts.length > 1 && !texts.some((text) => now.includes(text))) {
    throw new Stop(`none of the ${count(now.length, 'criterion', 'criteria')} read is one that was checked before, so this may be another issue's text, and ${count(dropped.length, 'result')} would be dropped. If issue ${issue} was reworded whole, record each AC again first.`)
  }
  if (dropped.length) {
    writeRows(dir, rows.filter((row) => !dropped.includes(row)))
    for (const { screenshot } of dropped) if (screenshot !== '-') rmSync(join(dir, screenshot), { force: true })
  }
  writeFileAtomic(join(dir, CRITERIA), JSON.stringify({ texts: now, renewed: [] }))
  return dropped.length ? [`dropped ${count(dropped.length, 'row')} of a criterion or target that changed or is gone since: ${dropped.map(({ ac, target }) => `${ac} ${target}`).join(', ')}`] : []
}

/** The criteria's `texts` at the last check, and the rows `renewed` since, each `<AC> <target>`, which are of the text as it is now. */
function lastCriteria(dir) {
  try {
    return { texts: [], renewed: [], ...JSON.parse(readFileSync(join(dir, CRITERIA), 'utf8')) }
  } catch {
    return { texts: [], renewed: [] }
  }
}

/** Adds a line per charter to [lines], and whether the exploration falls short: no charter at all, one with no row at any of the walk's [targets], or a row at another. */
function checkCharters(projectDir, issue, charters, all, targets, lines, isStale) {
  if (!charters.length) {
    lines.push(`INCOMPLETE: no charter was explored. Each is registered with charter ${issue} "<charter>" and driven to a row.`)
    return true
  }
  const rows = all.filter((row) => targets.includes(row.target))
  const strays = all.filter((row) => row.ac.startsWith(`EX-${issue}.`) && !rows.includes(row)).map((row) => offTarget(row, targets))
  let missing = 0
  let stale = 0
  for (const { key, text } of charters) {
    const mine = rows.filter((row) => row.ac === key)
    if (!mine.length) missing++
    if (mine.some(isStale)) stale++
    const results = mine.length ? mine.map((row) => (isStale(row) ? `${row.target} ${staleness(projectDir, row)}` : `${row.target} ${row.status}: ${row.note}`)).join(', ') : 'MISSING'
    lines.push(`${key}  ${text}: ${results}`)
  }
  const verb = missing === 1 ? 'lacks' : 'lack'
  if (missing) lines.push(`INCOMPLETE: ${missing} of ${count(charters.length, 'charter')} ${verb} a result.`)
  if (stale) lines.push(`${STALE}: ${stale} of ${count(charters.length, 'charter')} ${stale === 1 ? 'was' : 'were'} driven on code that changed since. ${AGAIN}`)
  if (strays.length) lines.push('rows that match no charter and target:', ...strays.map((stray) => `  ${stray}`))
  if (!missing && !stale && !strays.length) lines.push(`${count(charters.length, 'charter')}, every one with a result.`)
  return missing > 0 || stale > 0 || strays.length > 0
}

/** Lists [issue]'s charters with whether each was driven, and nothing of what it showed. */
function listCharters(projectDir, issue, fresh) {
  const dir = verifyDir(projectDir, issue)
  const charters = chartersOf(dir)
  const rows = rowsOf(dir)
  const lines = charters.map(({ key, text }) => {
    const mine = rows.filter((row) => row.ac === key)
    return `${key}  ${text}: ${mine.length ? (mine.every(fresh) ? 'driven' : 'driven on earlier code') : 'MISSING'}`
  })
  const missing = lines.filter((line) => line.endsWith(': MISSING')).length
  if (!charters.length) lines.push(`INCOMPLETE: no charter was explored. Each is registered with charter ${issue} "<charter>" and driven to a row.`)
  else if (missing) lines.push(`INCOMPLETE: ${missing} of ${count(charters.length, 'charter')} ${missing === 1 ? 'lacks' : 'lack'} a result.`)
  process.stdout.write(`${lines.join('\n')}\n`)
  if (missing || !charters.length) process.exitCode = 1
}

/** The charters registered in [dir], each `{ key, text }`, in order. */
function chartersOf(dir) {
  if (!existsSync(join(dir, CHARTERS))) return []
  return readFileSync(join(dir, CHARTERS), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [key, text] = line.split('\t')
      return { key, text }
    })
}

/** The body of [issue], through gh. */
function bodyOf(issue, projectDir) {
  const gh = spawnSync('gh', ['issue', 'view', issue, '--json', 'body', '--jq', '.body'], { cwd: projectDir, encoding: 'utf8' })
  if (gh.error || gh.status !== 0) throw new Stop(`gh could not read issue ${issue}: ${gh.error?.message ?? gh.stderr.trim().split('\n').at(-1)}`)
  return gh.stdout
}

/** The acceptance criteria of [issue], from its [file] or through gh; stops when it has none. */
function acsOf(issue, projectDir, file) {
  if (file !== undefined && !existsSync(resolve(projectDir, file))) throw new Stop(`no issue at ${file}.`)
  const text = file === undefined ? bodyOf(issue, projectDir) : readFileSync(resolve(projectDir, file), 'utf8')
  const parts = file === undefined ? new Map() : byIssue(text)
  const twice = file !== undefined && forged(text, file)
  if (twice) throw new Stop(twice)
  if (parts.size && !parts.has(issue)) throw new Stop(`${file} is the text of issue ${[...parts.keys()].join(' and ')}, not ${issue}.`)
  const acs = criteriaIn(parts.get(issue) ?? text)
  if (!acs.length) throw new Stop(`issue ${issue} has no acceptance criteria checklist, so there is nothing to check results against.`)
  return acs
}

const STALE = 'STALE'
const AGAIN = 'Walk again what a change since can reach, and carry the rest with why it cannot (carry <AC|EX> --note "<why>"; a charter that failed needs --decision or --ruling too, naming what settled it).'

/** The keys of the [issue]'s ACs and charters with a result that no longer stands for the code as it is now, by the project's stack [roots]. */
export function staleKeys(projectDir, issue, roots) {
  const dir = verifyDir(projectDir, issue)
  if (!existsSync(join(dir, HEAD))) return []
  const fresh = freshness(projectDir, roots)
  return [...new Set(rowsOf(dir).filter((row) => !fresh(row)).map(({ ac }) => ac))]
}

/** The keys of the [issue]'s results, those of them that stand carried from earlier code, and those that `failed` or were blocked. */
export function walkedKeys(projectDir, issue) {
  const rows = rowsOf(verifyDir(projectDir, issue))
  const keys = (list) => [...new Set(list.map(({ ac }) => ac))]
  return { walked: keys(rows), carried: keys(rows.filter(({ note }) => CARRIED.test(note))), failed: keys(rows.filter(({ status }) => ['fail', 'blocked'].includes(status))) }
}

/** The rows in [dir]. One written before rows named their code was walked on the code head names. */
function rowsOf(dir) {
  if (!existsSync(join(dir, RESULTS))) return []
  const head = existsSync(join(dir, HEAD)) ? idOf(readFileSync(join(dir, HEAD), 'utf8')) : ''
  return readFileSync(join(dir, RESULTS), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ac, target, status, screenshot, note = '', at = head] = line.split('\t')
      return { ac, target, status, screenshot, note, at }
    })
}

const count = (n, noun, nouns = `${noun}s`) => `${n} ${n === 1 ? noun : nouns}`

runAsScript(SCRIPT, 'verify-result', main)
