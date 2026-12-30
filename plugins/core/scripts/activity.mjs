/**
 * When something ran in a session or a subagent, and when a question waited for the user, read from
 * the times of the transcript's lines. The turn durations Claude Code logs can't tell: a turn that
 * asks the user something lasts until they answer, so one unanswered question read as a day's work.
 *
 * A transcript runs while the model answers (from the line it answers to its response), while a tool
 * call runs, however long, and while a background command it launched runs. A command that was
 * stopped, as a server is, isn't counted, since nothing tells its work from its idling. A permission
 * prompt can't be told from the call it holds, so it counts as running. The time the computer was asleep (sleep.mjs)
 * doesn't.
 *
 * A span is `[from, to]` in ms.
 */

import { toolResults, toolUses, typedPrompt } from './transcript-entries.mjs'

/** The tools that put a question to the user and wait for the answer. */
const ASKING = ['AskUserQuestion', 'ExitPlanMode']

/** How many of a message's last paragraphs count as its close, so options listed after a question don't hide it. */
const CLOSING = 3

/** A task's end as Claude Code tells the session: the tool call that launched it, how it ended, and its summary. */
const NOTIFICATION = /<tool-use-id>([^<]+)<\/tool-use-id>[\s\S]*?<status>(\w+)<\/status>(?:\s*<summary>([^<]*))?/g

/** How Claude Code answers, once a session is resumed, a tool call that was running when it ended. */
const CUT_OFF = '[Tool call interrupted: the session ended'

const timeOf = ({ timestamp }) => Date.parse(timestamp)

/**
 * The lines of one transcript, whole and in order, each response with `since`, when the line it answers was
 * written, or the line before it in the same response, never one before the last turn's end. Read before any line is left out, so a turn on another
 * branch in between is never taken for this response's. A compaction's summary answers nothing: it is
 * dated when it was prepared, which can be an hour before.
 */
export function withSince(entries) {
  let last = null
  return entries.map((entry) => {
    if (entry.type === 'system' && entry.subtype === 'turn_duration') last = null
    if ((entry.type !== 'user' && entry.type !== 'assistant') || entry.isCompactSummary) return entry
    const before = last
    last = entry
    const answers = entry.type === 'assistant' && before && (before.type === 'user' || (before.message?.id && before.message.id === entry.message?.id))
    return answers ? { ...entry, since: timeOf(before) } : entry
  })
}

/** Whether the tool [result] stands for a call that was running when its session ended. */
const isCutOff = ({ is_error: failed, content }) => failed === true && (typeof content === 'string' ? content : (content?.[0]?.text ?? '')).startsWith(CUT_OFF)

/**
 * The spans something ran in the transcript lines [entries], as `withSince` gives them, less those in [asleep]. A call the session's end cut off is
 * answered at the resume, hours later, so it counts until the last message before that, as nothing says when it stopped.
 */
export function ranIn(entries, asleep = []) {
  const spans = []
  const calls = new Map()
  let before = -Infinity
  for (const entry of entries) {
    const at = timeOf(entry)
    if (entry.since !== undefined) spans.push([entry.since, at])
    for (const { id, name } of toolUses(entry)) calls.set(id, { name, at })
    const results = toolResults(entry)
    const cut = results.some(isCutOff)
    for (const result of results) {
      const call = calls.get(result.tool_use_id)
      if (call && !ASKING.includes(call.name)) spans.push([call.at, isCutOff(result) ? Math.min(at, Math.max(call.at, before)) : at])
    }
    if (!cut && (entry.type === 'user' || entry.type === 'assistant') && at > before) before = at
    for (const [, id, status, summary = ''] of toldText(entry).matchAll(NOTIFICATION)) {
      // An exit code from 128 on is a signal's: the command was killed.
      const ended = status === 'completed' || (status === 'failed' && !(Number(/exit code (\d+)/.exec(summary)?.[1]) >= 128))
      if (ended && calls.get(id)?.name === 'Bash') spans.push([calls.get(id).at, at])
    }
  }
  return less(merged(spans), asleep)
}

/** The text a user line or a queued message tells the session, or none. */
function toldText({ type, message, attachment }) {
  const content = type === 'user' ? message?.content : type === 'attachment' ? attachment?.prompt : null
  return typeof content === 'string' ? content : Array.isArray(content) ? content.map((block) => block?.text ?? '').join('\n') : ''
}

/**
 * When a session's [entries] put a question to the user, by an asking tool or a turn that ends asking, and
 * when the user next said something: a prompt typed, one queued while the session worked, or an answer picked.
 */
export function questionsOf(entries, isSkill = () => true) {
  const asked = []
  const answered = []
  const asking = new Set()
  const goingOn = new Set(entries.filter((entry) => toolUses(entry).length).map(({ message }) => message.id))
  for (const entry of entries) {
    const at = timeOf(entry)
    for (const { id, name } of toolUses(entry)) if (ASKING.includes(name)) asking.add(id) && asked.push(at)
    if (toolResults(entry).some(({ tool_use_id: id }) => asking.has(id))) answered.push(at)
    if (entry.type === 'assistant' && !toolUses(entry).length && !(entry.message?.id && goingOn.has(entry.message.id)) && asksUser(textOf(entry))) asked.push(at)
    const queued = entry.type === 'attachment' && entry.attachment?.commandMode === 'prompt' && (entry.attachment.origin?.kind ?? 'human') === 'human'
    if (queued || typedPrompt(entry, isSkill)) answered.push(at)
  }
  return { asked, answered }
}

/** The text of the assistant [entry]. */
const textOf = ({ message }) => (Array.isArray(message?.content) ? message.content.filter((block) => block?.type === 'text').map((block) => block.text).join('\n\n') : '')

/** Whether [text], a turn's last message, ends asking the user something or says it waits for them; code, a heading and a table are no question. */
export function asksUser(text) {
  const close = text.replace(/```[\s\S]*?(?:```|$)/g, '').replace(/^\s*(?:#|\|).*$/gm, '').replace(/`[^`\n]*`/g, '').trim().split(/\n\s*\n/).slice(-CLOSING).join('\n\n')
  return /\?["'”’)*_\]]*(?:\s|$)/.test(close) || /\bwaiting (?:for|on) you\b|\bwaiting (?:for|on) your\b|\bneed your (?:call|answer|decision)\b|\btell me which\b/i.test(close)
}

/** The spans the questions of [sessions], each as `questionsOf` gives them, waited: each until the user's next message in any session, or without end. */
export function waitsOf(sessions) {
  const answered = sessions.flatMap((session) => session.answered).sort((a, b) => a - b)
  return merged(sessions.flatMap(({ asked }) => asked).map((at) => [at, answered.find((answer) => answer > at) ?? Infinity]))
}

/** [spans] in order with no overlap, so what ran side by side counts once. */
export function merged(spans) {
  const out = []
  for (const [from, to] of spans.filter(([from, to]) => to >= from).sort(([a], [b]) => a - b)) {
    const last = out.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else out.push([from, to])
  }
  return out
}

/** The spans both the merged [spans] and the merged [others] hold. */
export const overlap = (spans, others) => spans.flatMap(([from, to]) => others.filter(([start, end]) => start < to && end > from).map(([start, end]) => [Math.max(from, start), Math.min(to, end)]))

/** The merged [spans] without what [others] hold of them. */
const less = (spans, others) => others.reduce((left, [start, end]) => left.flatMap(([from, to]) => (start < to && end > from ? [[from, start], [end, to]].filter(([a, b]) => b > a) : [[from, to]])), spans)

/** How long the merged [spans] are together, in ms. */
export const lengthOf = (spans) => spans.reduce((ms, [from, to]) => ms + to - from, 0)

/** The time [ms] in UTC, to the second. */
export const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
