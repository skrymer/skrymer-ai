/**
 * The fixed lists a sign-off's resolutions pack classifies each finding by, so rework counts
 * compare across issues and releases (ADR 0051). The class is what the fix changed, after
 * Orthogonal Defect Classification's defect types, with code review's evolvability classes; the
 * step is the earliest implementation step that could have caught the finding before the
 * sign-off. The conductor writing the fix picks both, as ODC's programmer picks the type at fix
 * time. A value is added here, never renamed, so old counts keep their meaning.
 */

/** Each finding class, with what it covers. */
export const CLASSES = {
  'missing-behaviour': 'a criterion or behaviour the change was to deliver and does not',
  logic: 'a wrong result on the main path: a computation, a condition or an assignment',
  'edge-case': 'a boundary, an empty or missing value, or a failure path not handled',
  interface: 'a contract between modules broken or misused: an API, a schema, a type, a call',
  concurrency: 'ordering, a race, timing or shared state',
  security: 'a vulnerability, an exposed secret or an authorisation gap',
  'test-gap': 'behaviour no test pins, or a test that cannot fail',
  'test-weakened': 'an existing test the branch weakened',
  design: 'structure: a boundary crossed, duplication, dead code, a misplaced responsibility',
  'naming-docs': 'a name, a comment, a doc, a diagram or a glossary term',
  'build-config': 'the build, a dependency, packaging or configuration',
}

/** Each implementation step a finding could have been caught at, with when it catches one. */
export const STEPS = {
  settling: "the issue's own criteria: a state or an edge the build never settled with the user",
  'own-review': "the author's own read of the diff before the sign-off",
  lint: 'a lint rule or architecture test, existing or one that could be written',
  'skill-rule': 'a rule in a skill or playbook the build follows',
  test: 'a test the red-green loop would have written for the behaviour, had it been written',
  'tdd-red': 'the red step: a test that was written, had it been seen to fail first',
  'judge-only': "nothing before the sign-off's judging",
}
