# Finding classes and steps

Each Resolutions row of the pack carries a `class` and a `step`, one word each from the lists
below, so rework counts compare across issues and releases (ADR 0051). The lists are fixed:
`pack-lint.mjs` refuses any other word, and a new value is added, never renamed.

## Class: what the fix changes

Pick by what the fix changes, not by which agent found it or how bad it is. A finding dismissed
takes the class its fix would have had.

| class | covers |
| --- | --- |
| `missing-behaviour` | a criterion or behaviour the change was to deliver and does not |
| `logic` | a wrong result on the main path: a computation, a condition or an assignment |
| `edge-case` | a boundary, an empty or missing value, or a failure path not handled |
| `interface` | a contract between modules broken or misused: an API, a schema, a type, a call |
| `concurrency` | ordering, a race, timing or shared state |
| `security` | a vulnerability, an exposed secret or an authorisation gap |
| `test-gap` | behaviour no test pins, or a test that cannot fail |
| `test-weakened` | an existing test the branch weakened |
| `design` | structure: a boundary crossed, duplication, dead code, a misplaced responsibility |
| `naming-docs` | a name, a comment, a doc, a diagram or a glossary term |
| `build-config` | the build, a dependency, packaging or configuration |

## Step: the earliest that could have caught it

Pick the first step in the build, before the sign-off, that would have caught the finding as the
workflow stands, or with one rule added to it. `judge-only` is an answer, not a failure: some
findings only a fresh reader sees.

| step | catches it |
| --- | --- |
| `settling` | the issue's own criteria: a state or an edge the build never settled with the user |
| `own-review` | the author's own read of the diff before the sign-off |
| `lint` | a lint rule or architecture test, existing or one that could be written |
| `skill-rule` | a rule in a skill or playbook the build follows |
| `test` | a test the red-green loop would have written for the behaviour, had it been written |
| `tdd-red` | the red step: a test that was written, had it been seen to fail first |
| `judge-only` | nothing before the sign-off's judging |
