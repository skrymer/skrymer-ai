/**
 * Reading which skills a session has loaded from its transcript, shared by the skill gate, which
 * counts the skills loaded since the last compaction, and the session-start context, which names
 * the ones a compaction made it forget.
 */

/** The sign-off's skill, which conducts it. */
export const SIGN_OFF = 'core:feature-sign-off'

/** The skills the sign-off invokes as its own phases; each is part of the sign-off, not a gate. */
export const SIGN_OFF_PHASES = ['core:sign-off-judging', 'core:sign-off-close']

/**
 * The skills each stretch of the transcript between compactions loaded, through the Skill tool
 * or a typed slash command, oldest first. A stretch after a compaction also holds each skill
 * Claude Code re-attached whole there, its text the same as the one its last invocation loaded;
 * one cut short, or not re-attached, needs loading again. Each stretch also says whether it holds
 * a turn: a user or assistant entry other than the compaction's summary.
 */
function stretches(transcriptText) {
  const all = [{ loaded: new Set(), active: false }]
  // A Skill call's text comes in a meta entry naming its tool use, a typed command's in one whose
  // parent is the command; each is taken once, so a later meta entry can't replace it.
  const pending = new Map()
  const texts = new Map()
  for (const line of transcriptText.split('\n')) {
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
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
  return stretches(transcriptText).at(-1).loaded
}

/**
 * The skills the latest compaction made the session forget: those of the last stretch with a
 * turn, since a compaction is followed only by its summary and attachments. Its own boundary may or may not be in the transcript yet when a
 * SessionStart hook reads it, and this holds either way.
 */
export function forgottenSkills(transcriptText) {
  return stretches(transcriptText).findLast((stretch) => stretch.active)?.loaded ?? new Set()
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

/**
 * The sign-off's skills the latest compaction made a running sign-off forget, oldest first: the
 * sign-off's own skill and each phase skill it invoked since it last started, less any Claude Code
 * re-attached whole after the compaction. None once the sign-off is over: the user typed a slash
 * command for another skill, or a prompt after its retro miner returned.
 */
export function signOffToReload(transcriptText) {
  let invoked = null
  let retroCall = null
  let retroDone = false
  for (const line of transcriptText.split('\n')) {
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const content = entry?.message?.content
    const typed = entry?.type === 'user' && !entry.isMeta && !entry.isCompactSummary && typedText(content)
    if (typed !== null && typed !== false) {
      const command = typed.match(/<command-name>\/([^<\s]+)<\/command-name>/)?.[1]
      if (command === SIGN_OFF) [invoked, retroCall, retroDone] = [new Set([SIGN_OFF]), null, false]
      else if (invoked && (command || retroDone)) invoked = null
      continue
    }
    if (!Array.isArray(content)) continue
    for (const part of content) {
      if (part?.type === 'tool_use' && part.name === 'Skill' && typeof part.input?.skill === 'string') {
        if (part.input.skill === SIGN_OFF) [invoked, retroCall, retroDone] = [new Set([SIGN_OFF]), null, false]
        else if (invoked && SIGN_OFF_PHASES.includes(part.input.skill)) invoked.add(part.input.skill)
      }
      if (invoked && part?.type === 'tool_use' && part.name === 'Agent' && part.input?.subagent_type === 'core:retro-miner') retroCall = part.id
      if (invoked && part?.type === 'tool_result' && retroCall && part.tool_use_id === retroCall) retroDone = true
    }
  }
  if (!invoked) return []
  // Only a stretch with no turn yet is the one after the compaction, holding what was re-attached.
  const last = stretches(transcriptText).at(-1)
  return [...invoked].filter((skill) => last.active || !last.loaded.has(skill))
}

/** The text the user typed in [content], or null when it is none (a tool result, or no text). */
function typedText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || content.some((part) => part?.type === 'tool_result')) return null
  const text = content.filter((part) => part?.type === 'text').map((part) => part.text).join('')
  return text || null
}
