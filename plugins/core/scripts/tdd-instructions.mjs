/**
 * Probity's default rule that gates production code on an observed failing test is worded
 * loosely enough that the validator applies it to the write adding the test, and refuses a
 * red step for not having failed before it exists (nizos/probity#51). This is the wording of
 * the upstream fix, nizos/probity#52; drop it once a release ships that fix. If the text it
 * replaces is gone, the defaults pass through unchanged.
 */
const OBSERVED_FAILURE_RULE = {
  loose: `  - A test added to drive new behavior must be observed failing for
    the right reason (an assertion, not a syntax or import error) in
    a prior test run before production code may be written to satisfy
    it.`,
  scoped: `  - Production code that satisfies a new test may not be written until
    that test has been observed failing for the right reason (an
    assertion, not a syntax or import error) in a prior test run. This
    gates the production write, never the write that adds the test: a
    test cannot fail before it exists, so "no failing run yet" is never
    a reason to block adding one.`,
}

export const scopeObservedFailureToProductionWrites = (defaults) =>
  defaults.replace(OBSERVED_FAILURE_RULE.loose, OBSERVED_FAILURE_RULE.scoped)

/**
 * The validator has refused moving an inline check onto a schema as new behavior, and it often passes a
 * move that also adds a rule the check never had (#304). This example, placed after Probity's own on
 * helpers, has it compare the two rule by rule. If that example is gone, the defaults pass through
 * unchanged. `scripts/evals/tdd-gate.mjs` in the repo counts the verdicts.
 */
const HELPERS_EXAMPLE = `Extracting a helper whose behavior appears
    nowhere else is net new and requires a failing test first.`
const SCHEMA_EXAMPLE = `
  - Moving an existing inline check onto a library or a schema, in
    one write or several (the schema first, its use next), when the
    code being replaced already enforces every rule of the schema.
    Compare the two rule by rule before you pass it. A rule the
    replaced code does not enforce is new behavior and requires a
    failing test first, however small it is beside the move: block and
    name that rule.`

export const allowMovesOntoASchema = (defaults) => defaults.replace(HELPERS_EXAMPLE, HELPERS_EXAMPLE + SCHEMA_EXAMPLE)

/**
 * The validator answers without thinking first, and Probity asks for its verdict before the reason. For a new
 * test it then often wrote "violation" and argued in the reason that the write was allowed after all, or asked
 * for the red the write is there to make (#649). For a write that adds a test this has it reason first, which
 * Probity's parser takes. Other writes keep Probity's order: with this one, the validator talked itself into
 * passing a rule added to a schema before its use. `scripts/evals/tdd-gate.mjs` in the repo counts the verdicts.
 */
const VERDICT_LAST = `

### When the pending write adds a test, reach the verdict last

For a write that adds a test, and only then, answer with the two keys
of the response format in this order, and give the reason for a pass
too: {"reason":"<your reasoning>","kind":"pass"|"violation"}. A
verdict written first is a guess, so let "kind" be what the reason
ends on. In the reason, settle these in a few words each, then apply
the rules:

  - Which new tests does the write add, and does it change production
    code? An edit the session shows as refused was never made.
  - Did the last test run leave an earlier test failing? If so, that
    test's production code comes before another new test.
  - If the write only adds one new test and no earlier test is failing,
    it is the red step. Nobody can have seen the new test fail, since
    it is run after this write. That its behavior is new, or not
    implemented yet, is no violation.`

export const reachTheVerdictLast = (defaults) => defaults + VERDICT_LAST
