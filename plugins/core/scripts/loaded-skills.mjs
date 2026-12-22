/**
 * Reading which skills a session has loaded from its transcript, shared by the skill gate, which
 * counts the skills loaded since the last compaction, and the session-start context, which names
 * the ones a compaction made it forget.
 */

import { SIGN_OFF, SIGN_OFF_PHASES, isRunning, newPhases, walk } from './sign-off-phases.mjs'

/** The transcript's entries, each line parsed; a line that isn't JSON is skipped. */
function parse(transcriptText) {
  return transcriptText.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)]
    } catch {
      return []
    }
  })
}

/**
 * The skills each stretch of the transcript between compactions loaded, through the Skill tool
 * or a typed slash command, oldest first. A stretch after a compaction also holds each skill
 * Claude Code re-attached whole there, its text the same as the one its last invocation loaded;
 * one cut short, or not re-attached, needs loading again. Each stretch also says whether it holds
 * a turn: a user or assistant entry other than the compaction's summary.
 */
function stretches(entries) {
  const all = [{ loaded: new Set(), active: false }]
  // A Skill call's text comes in a meta entry naming its tool use, a typed command's in one whose
  // parent is the command; each is taken once, so a later meta entry can't replace it.
  const pending = new Map()
  const texts = new Map()
  for (const entry of entries) {
    if (isCompaction(entry)) {
      all.push({ loaded: new Set(), active: false })
      continue
    }
    const stretch = all.at(-1)
    if (entry?.attachment?.type === 'invoked_skills' && Array.isArray(entry.attachment.skills)) {
      for (const skill of entry.attachment.skills) {
        if (typeof skill?.content === 'string' && texts.get(skill.name) === skill.content) stretch.loaded.add(skill.name)
      }
      continue
    }
    if (entry?.type === 'user' || entry?.type === 'assistant') stretch.active = true
    const content = entry?.message?.content
    if (typeof content === 'string') {
      const typed = content.match(/<command-name>\/([^<\s]+)<\/command-name>/)
      if (typed) {
        stretch.loaded.add(typed[1])
        if (entry.uuid) pending.set(entry.uuid, typed[1])
      }
    }
    if (!Array.isArray(content)) continue
    const key = entry.isMeta && [entry.sourceToolUseID, entry.parentUuid].find((id) => pending.has(id))
    if (key) {
      texts.set(pending.get(key), content.map((part) => (part?.type === 'text' ? part.text : '')).join(''))
      pending.delete(key)
    }
    for (const part of content) {
      if (part?.type === 'tool_use' && part.name === 'Skill' && typeof part.input?.skill === 'string') {
        stretch.loaded.add(part.input.skill)
        pending.set(part.id, part.input.skill)
      }
    }
  }
  return all
}

/** A compaction clears the loaded skills, because its summary does not carry a skill's text forward; only what Claude Code re-attaches whole counts again. */
function isCompaction(entry) {
  return entry?.isCompactSummary === true || (entry?.type === 'system' && entry?.subtype === 'compact_boundary')
}

/** The skills the session has loaded since its last compaction. */
export function loadedSkills(transcriptText) {
  return stretches(parse(transcriptText)).at(-1).loaded
}

/**
 * The skills the latest compaction made the session forget: those of the last stretch with a
 * turn, since a compaction is followed only by its summary and attachments. Its own boundary may or may not be in the transcript yet when a
 * SessionStart hook reads it, and this holds either way.
 */
export function forgottenSkills(transcriptText) {
  return lastActive(stretches(parse(transcriptText)))
}

/** The skills of the last stretch of [all] with a turn. */
const lastActive = (all) => all.findLast((stretch) => stretch.active)?.loaded ?? new Set()

/**
 * What the latest compaction made the session forget, from one read of [transcriptText]: the
 * skills it had loaded (`forgottenSkills`), and the sign-off's skills a running sign-off needs
 * reloaded (`signOff`), oldest first. The latter are the sign-off's own skill and each phase skill
 * invoked since it was last entered, the judging phase dropped once the close phase began, less any
 * Claude Code re-attached whole after the compaction; none unless the sign-off is running as the
 * instance summary's phases read it ([isSkill] names the skills that count), so a sign-off left
 * for rework, stopped, or finished with its report needs none.
 */
export function afterCompaction(transcriptText, isSkill) {
  const entries = parse(transcriptText)
  const all = stretches(entries)
  const forgotten = lastActive(all)
  const state = newPhases()
  try {
    walk(entries.filter((entry) => entry && typeof entry === 'object'), isSkill, state)
  } catch {
    // A line the walk can't read costs only the sign-off line, never the gated skills' one.
    return { forgotten, signOff: [] }
  }
  if (!isRunning(state)) return { forgotten, signOff: [] }
  const [judging, close] = SIGN_OFF_PHASES
  const needed = [SIGN_OFF, ...SIGN_OFF_PHASES.filter((phase) => state.invoked.has(phase) && !(phase === judging && state.invoked.has(close)))]
  // Only a stretch with no turn yet is the one after the compaction, holding what was re-attached.
  const last = all.at(-1)
  return { forgotten, signOff: needed.filter((skill) => last.active || !last.loaded.has(skill)) }
}

/**
 * A plugin skill (`plugin:name`) counts only under its own namespace; a project skill also
 * counts as a worktree-scoped copy (`<path>:name`), whose scope is a path, unlike a plugin's.
 */
export function isLoaded(skill, loaded) {
  return loadedAs(skill, loaded) !== undefined
}

/** The name [skill] was loaded under, by [isLoaded]'s rule, or undefined. */
export function loadedAs(skill, loaded) {
  if (skill.includes(':')) return loaded.has(skill) ? skill : undefined
  return [...loaded].find((name) => name === skill || (name.endsWith(`:${skill}`) && name.includes('/')))
}
