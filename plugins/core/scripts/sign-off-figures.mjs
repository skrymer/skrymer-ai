/**
 * What weighs the rework report's sign-offs against each other (#533): each one's size, an issue's active time
 * for the lines it changed, and what the user made of the decisions it took. Each reads the workflow event log or
 * the decisions files of this clone, and says so where a release logged nothing to read.
 */

import { existsSync } from 'node:fs'
import { ANSWER, decisionsIn, OUTCOME, OVERTURNED, OVERTURNED_BY, readDecisions } from './decisions.mjs'
import { issuesOfBranch } from './session-ledger.mjs'
import { duration, plural } from './transcript.mjs'

const PER = 1000
const isPlan = ({ type }) => type === 'sign-off-plan'
/** The lines a plan logged, or undefined for none or what is no count. */
const countIn = ({ lines }) => (Number.isInteger(lines) && lines >= 0 ? lines : undefined)

/**
 * The plans that start a sign-off, of an issue's [events], where no transcript shows one start. One that `ends` runs
 * until its end is recorded on its branch, so the plans until then are its own; an older release recorded no end,
 * and each of its plans starts one.
 */
export function startingPlans(events) {
  const open = new Set()
  return events.filter((event) => {
    if (event.type === 'sign-off-done') open.delete(event.branch)
    if (!isPlan(event)) return false
    const starts = !event.ends || !open.has(event.branch)
    if (event.ends) open.add(event.branch)
    return starts
  })
}

/**
 * How big the sign-off was whose [events] these are, by its last plan and those before it on that branch since its last end:
 * `{ size, lines, grown }`, `grown` the lines when a small one became full. Null when it logged no plan. The size and
 * the lines are undefined where the plan has none.
 */
export function sizeIn(events) {
  const on = events.findLast(isPlan)?.branch
  const own = events.filter(({ branch }) => branch === on)
  const last = own.findLastIndex(isPlan)
  if (last < 0) return null
  const from = own.slice(0, last).findLastIndex(({ type }) => type === 'sign-off-done') + 1
  const plans = own.slice(from, last + 1).filter(isPlan)
  const [first] = plans
  const full = first.size === 'small' && plans.find(({ size }) => size === 'full')
  return { size: first.size, lines: countIn(first), ...(full && { grown: { lines: countIn(full) } }) }
}

/** What the report says of a sign-off's [size], as `sizeIn` reads it. */
export function sizeLine(size) {
  if (!size) return 'unavailable: no plan was logged'
  if (!size.size) return 'unavailable: its plan is from a release that logged none'
  return `${size.size}, ${linesOf(size)}${size.grown ? `, grown to full, ${linesOf(size.grown)}` : ''}`
}

const linesOf = ({ lines }) => (lines === undefined ? 'changed source lines unavailable' : plural(lines, 'changed source line'))

/**
 * An issue's speed from its [signOffs], each with its `time` and `size`, and its [events]: `{ ms, atLeast, branches }`,
 * the active time by the start of each run of a sign-off, whether a lost transcript makes it the least it can be, and the lines of the last plan
 * on each branch, since an issue can take several. `{ why }` where a figure would be missing or mislead.
 */
export function speedOf(signOffs, events) {
  if (signOffs.length && signOffs.every(({ size }) => size?.size === 'small' && !size.grown)) return { why: 'none: only small sign-offs, whose cost is mostly fixed' }
  const branches = new Map(events.filter(isPlan).map((plan) => [plan.branch, countIn(plan)]))
  const unknown = [...branches].filter(([, lines]) => lines === undefined).map(([branch]) => branch)
  if (unknown.length || !branches.size) return { why: `unavailable: no lines were logged${unknown.length ? ` for ${unknown.join(', ')}` : ''}` }
  if (signOffs.some(({ time }) => !time)) return { why: 'unavailable: a sign-off has no time, as its session ledger or its transcripts are gone' }
  if (!sum(branches.values())) return { why: 'none: no source line changed' }
  const ms = new Map()
  for (const [run, time] of signOffs.flatMap((signOff) => [...signOff.time.active])) ms.set(run, (ms.get(run) ?? 0) + time)
  return { ms, atLeast: signOffs.some(({ time }) => time.partial), branches }
}

/** What the report says of a [speed]. */
export function speedLine({ why, ms, atLeast, branches }) {
  if (why) return why
  const lines = sum(branches.values())
  return `${atLeast ? 'at least ' : ''}${duration((sum(ms.values()) / lines) * PER)} active per ${PER.toLocaleString('en')} changed source lines, over ${lines.toLocaleString('en')}`
}

/**
 * The [speeds] of all issues in one, a run and a branch two of them share counted once. One of the two may have gone on
 * in that run on a branch of its own, so the longer time holds both.
 */
export function speedOfAll(speeds) {
  const known = speeds.filter(({ why }) => !why)
  if (!known.length) return 'unavailable: no issue has one'
  const ms = new Map()
  for (const [key, time] of known.flatMap((speed) => [...speed.ms])) ms.set(key, Math.max(time, ms.get(key) ?? 0))
  return `${speedLine({ ms, branches: new Map(known.flatMap(({ branches }) => [...branches])), atLeast: known.some(({ atLeast }) => atLeast) })}, in ${known.length} of ${plural(speeds.length, 'issue')}`
}

/**
 * The decisions logged for [issue], by the file that holds them: its own, or that of the first issue a branch of its
 * [events] names, which holds those of every issue on that branch. `{ files, known }`, `known` false with none of a
 * release that logged them.
 */
export function decisionsOf(common, issue, events) {
  const keys = new Set([issue, ...events.flatMap(({ branch }) => (typeof branch === 'string' ? issuesOfBranch(branch).slice(0, 1) : []))])
  const files = new Map([...keys].map((key) => decisionsIn(common, key)).filter(existsSync).map((file) => [file, readDecisions(file)]))
  return { files, known: files.size > 0 || events.some((event) => isPlan(event) && event.size) }
}

/** What the report says of the decisions [found] for one issue or several, a file two of them share counted once. */
export function decisionsLine(found) {
  const missing = found.filter(({ known }) => !known).length
  if (missing === found.length) return `unavailable: ${found.length === 1 ? 'its release' : 'their releases'} logged none`
  const entries = [...new Map(found.flatMap(({ files }) => [...files])).values()].flat().map(({ fields }) => fields)
  const answered = entries.filter((fields) => fields[ANSWER])
  const overturned = answered.filter((fields) => (fields[OUTCOME] ? fields[OUTCOME] === OVERTURNED : fields[OVERTURNED_BY]))
  const unsaid = answered.filter((fields) => !fields[OUTCOME] && !fields[OVERTURNED_BY]).length
  const counts = entries.length ? `${entries.length} logged, ${answered.length} answered, ${overturned.length} overturned${unsaid ? `; ${unsaid} answered with ${unsaid === 1 ? 'its' : 'their'} outcome unavailable` : ''}` : 'none logged'
  return `${counts}${missing ? `; unavailable in ${missing} of ${plural(found.length, 'issue')}` : ''}`
}

const sum = (numbers) => [...numbers].reduce((total, each) => total + each, 0)
