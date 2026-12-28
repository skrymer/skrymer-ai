/**
 * The parsing of each mutation engine more than one pack runs, keyed by the `engine` a pack's
 * `mutation` block names. Core fills a pack's `targets`, `mutants` and `survivors` from here, and
 * a pack that gives its own keeps them (ADR 0010: the parsing is the engine's).
 */

/** Stryker's statuses for a mutant no test detected; Timeout counts as a kill. */
const UNDETECTED = new Set(['Survived', 'NoCoverage'])
/** Stryker's statuses for a mutant that never ran against the tests, so measured nothing, each with what became of it. */
const NEVER_RAN = { CompileError: 'failed to compile', RuntimeError: 'crashed', Ignored: 'ignored' }
const REPLACEMENT_CAP = 80

let parsed = { json: null, mutants: [] }

/** Every mutant in a Stryker `mutation.json` [json], with the file it is in; the sweep counts and then lists them, so the last report is kept parsed. */
function strykerMutants(json) {
  if (parsed.json !== json) parsed = { json, mutants: Object.entries(JSON.parse(json).files).flatMap(([file, { mutants }]) => mutants.map((mutant) => ({ file, ...mutant }))) }
  return parsed.mutants
}

export const ENGINES = {
  stryker: {
    /** Each scoped file as its own `--mutate` pattern, its `[` escaped, as a route like `[slug]` is a glob class to Stryker. */
    targets: (files) => files.map((file) => file.replaceAll('[', '[[]')),
    /** Every mutant made, by its file, with `lost` saying what became of one that never ran against the tests. */
    mutants: (json) => strykerMutants(json).map(({ file, status }) => ({ file, ...(NEVER_RAN[status] && { lost: NEVER_RAN[status] }) })),
    /**
     * Every mutant no test detected, keyed to the report's file (relative to the stack root, where
     * Stryker runs) and starting line, with the line it `end`s on when it runs over several, `whole` for a body or literal. A replacement is folded onto one line and capped, so it
     * fits one row of the survivors file.
     */
    survivors: (json) =>
      strykerMutants(json)
        .filter(({ status }) => UNDETECTED.has(status))
        .map(({ file, location, mutatorName, replacement = '', status }) => ({
          file,
          line: location.start.line,
          ...(location.end?.line > location.start.line && { end: location.end.line, ...(WHOLE.test(mutatorName) && { whole: true }) }),
          mutator: mutatorName,
          replacement: oneLine(replacement),
          status,
        })),
  },
}

/** Mutants of a whole body or literal, whose later lines mostly have mutants of their own: a change to one line of a long function is no change to all of it. */
const WHOLE = /Block|ArrowFunction|ObjectLiteral|ArrayDeclaration|StringLiteral/

function oneLine(text) {
  const folded = text.replace(/\s+/g, ' ').trim()
  return folded.length > REPLACEMENT_CAP ? `${folded.slice(0, REPLACEMENT_CAP - 1)}…` : folded
}
