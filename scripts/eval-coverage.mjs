import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const frontmatter = (content) => content.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, '$2')

/** The names of the directories in [dir]; none when it doesn't exist. */
const subdirs = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [])

/**
 * Every skill in every plugin under [root] needs an eval case in its plugin's `evals/` tagged
 * `[behaviour, <skill>]`, and one the model can invoke a case tagged `[trigger, <skill>]` too.
 * Only `disable-model-invocation: true` stops the model; `user-invocable: false` hides a skill
 * from the / menu and leaves the model as its only way in. Cases are matched by the `tags` in
 * each case's `prompt.md` frontmatter. A gap is named `<plugin>/<skill> <kind>`: one in [allowed]
 * is no problem, but an entry in it that is no longer a gap is, so the list can only shrink.
 */
export function findEvalCoverageProblems(root, allowed) {
  const gaps = new Map()
  for (const plugin of subdirs(join(root, 'plugins'))) {
    const dir = join(root, 'plugins', plugin)
    const tagSets = subdirs(join(dir, 'evals'))
      .map((name) => join(dir, 'evals', name, 'prompt.md'))
      .filter(existsSync)
      .map((path) => frontmatter(readFileSync(path, 'utf8')).match(/^tags:\s*\[(.*)\]\s*$/m)?.[1].split(',').map(unquote) ?? [])
    for (const skill of subdirs(join(dir, 'skills')).filter((name) => existsSync(join(dir, 'skills', name, 'SKILL.md')))) {
      const fields = frontmatter(readFileSync(join(dir, 'skills', skill, 'SKILL.md'), 'utf8'))
      const disabled = unquote(fields.match(/^disable-model-invocation:([^#\n]*)/m)?.[1] ?? '') === 'true'
      for (const kind of disabled ? ['behaviour'] : ['behaviour', 'trigger']) {
        if (!tagSets.some((tags) => tags.includes(kind) && tags.includes(skill))) gaps.set(`${plugin}/${skill} ${kind}`, `${plugin}/${skill} has no eval case tagged [${kind}, ${skill}]`)
      }
    }
  }
  return [
    ...[...gaps].filter(([id]) => !allowed.includes(id)).map(([, problem]) => problem),
    ...allowed.filter((id) => !gaps.has(id)).map((id) => `"${id}" is allowed but no longer a gap; take it off the list`),
  ]
}
