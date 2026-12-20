/**
 * Reading which skills a session has loaded from its transcript, shared by the skill gate, which
 * counts the skills loaded since the last compaction, and the session-start context, which names
 * the ones a compaction made it forget.
 */

/**
 * The skills each stretch of the transcript between compactions loaded, through the Skill tool
 * or a typed slash command, oldest first, with whether the stretch holds a turn: a user or
 * assistant entry other than the compaction's summary.
 */
function stretches(transcriptText) {
  const all = [{ loaded: new Set(), active: false }]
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
    if (entry?.type === 'user' || entry?.type === 'assistant') stretch.active = true
    const content = entry?.message?.content
    if (typeof content === 'string') {
      const typed = content.match(/<command-name>\/([^<\s]+)<\/command-name>/)
      if (typed) stretch.loaded.add(typed[1])
    }
    if (!Array.isArray(content)) continue
    for (const part of content) {
      if (part?.type === 'tool_use' && part.name === 'Skill' && typeof part.input?.skill === 'string') {
        stretch.loaded.add(part.input.skill)
      }
    }
  }
  return all
}

/** A compaction clears the loaded skills, because its summary does not carry a skill's text forward. */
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
