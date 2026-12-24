#!/usr/bin/env node
/**
 * Merges a PR of this repo, and refuses one no adversary passed.
 *
 *   node scripts/merge.mjs <pr>
 *
 * The newest verdict on the PR's head has to be a PASS (verdicts.mjs), where a rebase that changed
 * nothing in the change keeps the verdict it had. Then it waits for CI, squash-merges that very head
 * once CI is green, and removes the branch. `gh pr merge` is denied to the agent, so this is its one
 * way to merge. The maintainer can always merge on GitHub.
 */

import { spawnSync } from 'node:child_process'
import { mainCheckout, newestVerdict, sameChange, transcriptsOf, verdictsIn } from './verdicts.mjs'

const POLL_MS = 20_000
/** How many looks CI gets to report its first check. */
const LOOKS_FOR_CHECKS = 15

const said = (run) => (run.stderr || run.error?.message || 'no output').trim()

/** Merges [pr], or says why not: `{ ok, message }`. */
export async function mergePr({ pr, gh, verdictOn, deleteBranch, sleep }) {
  const refuse = (message) => ({ ok: false, message })
  const view = () => {
    const run = gh(['pr', 'view', pr, '--json', 'state,isDraft,headRefOid,headRefName,baseRefName,isCrossRepository'])
    if (run.status !== 0) throw new Error(`gh couldn't show #${pr}: ${said(run)}`)
    return JSON.parse(run.stdout)
  }
  const { state, isDraft, headRefOid: head, headRefName, baseRefName, isCrossRepository } = view()
  if (state !== 'OPEN') return refuse(`#${pr} is ${state.toLowerCase()}`)
  if (isDraft) return refuse(`#${pr} is a draft`)
  const unchecked = () => {
    const found = verdictOn(head, baseRefName)
    if (found?.verdict === 'PASS') return null
    if (found) return `the adversary blocked ${head}. Fix what it found, push, and send the same adversary the new commit.`
    return `no adversary passed ${head}. Launch the adversary agent on that commit, or send it to the one that checked the version before. It ends with VERDICT: PASS and the commit when nothing blocks it.`
  }
  // Before the wait too, since a check takes minutes that CI is running anyway.
  const missing = unchecked()
  if (missing) return refuse(missing)

  for (let looks = 1; ; looks++) {
    const checks = JSON.parse(gh(['pr', 'checks', pr, '--json', 'bucket,name']).stdout || '[]')
    const red = checks.filter(({ bucket }) => bucket === 'fail' || bucket === 'cancel')
    if (red.length) return refuse(`CI is red: ${red.map(({ name }) => name).join(', ')}`)
    if (checks.length && checks.every(({ bucket }) => bucket !== 'pending')) break
    if (!checks.length && looks >= LOOKS_FOR_CHECKS) return refuse('CI reported no checks')
    await sleep()
  }

  const now = view()
  if (now.headRefOid !== head) return refuse(`the head moved to ${now.headRefOid} while CI ran`)
  const since = unchecked()
  if (since) return refuse(since)
  const merged = gh(['pr', 'merge', pr, '--squash', '--match-head-commit', head])
  if (merged.status !== 0) return refuse(`gh didn't merge it: ${said(merged)}`)
  if (!isCrossRepository) deleteBranch(headRefName)
  return { ok: true, message: `merged #${pr} at ${head}` }
}

if (import.meta.main) {
  const [pr, ...rest] = process.argv.slice(2)
  if (!/^\d+$/.test(pr ?? '') || rest.length) {
    console.error('usage: node scripts/merge.mjs <pr>')
    process.exit(2)
  }
  const run = (command, args) => spawnSync(command, args, { encoding: 'utf8' })
  const dir = process.cwd()
  const verdictOn = (head, base) => {
    run('git', ['fetch', '--quiet', 'origin', base, `pull/${pr}/head`])
    return newestVerdict(verdictsIn(transcriptsOf(mainCheckout(dir))), (version) => sameChange(dir, `origin/${base}`, version, head))
  }
  try {
    const { ok, message } = await mergePr({ pr, verdictOn, gh: (args) => run('gh', args), deleteBranch: (name) => run('git', ['push', '--quiet', 'origin', '--delete', name]), sleep: () => new Promise((done) => setTimeout(done, POLL_MS)) })
    console[ok ? 'log' : 'error'](ok ? message : `NOT MERGED: ${message}`)
    process.exitCode = ok ? 0 : 1
  } catch (error) {
    console.error(`NOT MERGED: ${error.message}`)
    process.exitCode = 1
  }
}
