/**
 * The steps that compare what a pack generates, such as jOOQ's classes, an OpenAPI document or an API
 * client, with what was there or what is committed: one copy, which core hands each pack's `check` and
 * `ciAfter` in their context, as packs load apart and can't import it.
 */

/**
 * The check's step regenerating [path] with [regenerate]: it copies [path] aside, regenerates, and
 * fails when that changed, added or deleted a file, naming each, and saying it is not what [source].
 * It compares with the tree it found, not the commit, so what was regenerated but not yet committed
 * passes, while an edited input whose output wasn't regenerated fails. Regenerating leaves the
 * output current, to commit. It compares copies taken before and after, their empty folders pruned,
 * as git tracks none, and leaves the output as the generator wrote it, so a build tool that records
 * its outputs, such as Gradle, finds its task up to date. A
 * path holding no file is nothing; where one side is nothing, each file on the other is named, new
 * or deleted, as diff names a changed folder's. Only diff's 1 is drift: a comparison in trouble,
 * a failed copy among it, fails with diff's 2, and a failed regeneration with its own, saying too
 * when it changed the output first, as a test run can before a later step fails. On a
 * failure the generated files that differ from HEAD or are untracked are listed after [pending],
 * plainly. On a pass they are listed as a warning to commit them: in `just check`, where they are
 * normal before a commit, and as a failure in the sign-off (SKRYMER_AI_SIGN_OFF), which signs off
 * what CI will see. [pending] is printf's argument, never its format. The copies go on exit,
 * interrupted too. One line, as the justfile runs each.
 */
export const regenerationStep = ({ path, regenerate, source, pending }) => [
  'sh',
  '-c',
  [
    'snap=$(mktemp -d) || exit',
    `trap 'rm -rf "$snap"' EXIT`,
    `trap 'exit 130' INT`,
    `trap 'exit 143' TERM`,
    'nothing() { [ -z "$(find "$1" -type f 2>/dev/null)" ]; }',
    'listed() { find "$snap/$1" -type f 2>/dev/null | sort | while IFS= read -r file; do printf \'%s: %s%s\\n\' "$2" "$0" "${file#"$snap/$1"}"; done >&2; }',
    '{ [ ! -e "$0" ] || cp -R "$0" "$snap/before"; } || exit',
    regenerate.join(' '),
    'built=$?',
    // The comparison is of copies, their empty folders pruned, as git tracks none: the output stays as the generator wrote it.
    // A copy that fails is the comparison in trouble, diff's 2.
    '{ [ ! -e "$0" ] || cp -R "$0" "$snap/after"; } || exit 2',
    'for side in "$snap/before" "$snap/after"; do [ ! -d "$side" ] || find "$side" -mindepth 1 -type d -empty -delete 2>/dev/null; done',
    'if [ -e "$snap/before" ] && [ -e "$snap/after" ]; then ( cd "$snap" && diff -r -q before after ) >&2; else nothing "$snap/before" && nothing "$snap/after" || { listed after new; listed before deleted; false; }; fi',
    'status=$?',
    `[ $status -ne 1 ] || if [ $built -ne 0 ]; then echo "$0 changed while ${regenerate.join(' ')} failed: commit what changed there once it passes." >&2; else echo "$0 is not what ${source}: ${regenerate.join(' ')} has regenerated it, so commit what changed there." >&2; fi`,
    'pending=$(git status --porcelain --untracked-files=all -- "$0" 2>/dev/null)',
    // A failing step lists what differs from HEAD plainly; only a pass warns that it must be committed.
    `if [ -n "$pending" ] && { [ $built -ne 0 ] || [ $status -ne 0 ]; }; then printf '%s:\\n%s\\n' "${pending}" "$pending" >&2; fi`,
    '[ $built -eq 0 ] || exit $built',
    '[ $status -eq 0 ] || exit $status',
    '[ -n "$pending" ] || exit 0',
    `printf 'warning: %s, and must be committed:\\n%s\\n' "${pending}" "$pending" >&2`,
    '[ -z "$SKRYMER_AI_SIGN_OFF" ] || { echo "The sign-off checks what CI will see: commit what is listed first." >&2; exit 1; }',
  ].join('; '),
  path,
]

/** CI's step failing on a changed, deleted or new file under [path], from the commit, [name]d: `git diff` alone misses a new one. */
export const committed = (path, name) => ({ name, run: ['sh', '-c', 'git diff --exit-code -- "$0" && test -z "$(git status --porcelain -- "$0")"', path] })
