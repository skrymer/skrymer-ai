# `core` runs Probity with a config it ships, and decides what is gated itself

Probity loads its config through jiti, which resolves only `@nizos/probity` itself. A project `probity.config.ts` that re-exports from the project config can't resolve `'skrymer-ai'`, and only `core` can find the packs whose conventions name the gated trees. So the project has no Probity config at all. `core`'s TDD gate reads the merged config, and for a write to a gated file it runs `npx -y @nizos/probity@<exact version> --config <core>/scripts/probity.config.mjs`. That config applies `enforceTdd` to every write it is handed, because the gate has already decided the write is gated. A project installs nothing, so a Kotlin-only repo needs no `package.json`. The version is pinned exactly, so an upstream release reaches projects only through a `core` release. Probity's first run per version downloads it, which takes about 20 seconds. Ungated writes never start it.

The gate gives Probity a copy of the session's transcript that holds only the `user` and `assistant` records (#615). Claude Code repeats each tool call in an `api-request-blob` record, and Probity 1.10.1 counts it as another call, so of the 20 calls it judges by, about half were repeats without output and an observed red dropped out. The copy goes once Probity itself looks at a record's type.

The gated trees are a positive list: each pack names its source globs relative to a root (`kotlin-spring`: `src/**/*.kt`), they expand under every stack root, and a project can add globs of its own. Generated code and build output stay outside the list by construction, with no exclusion list to maintain. The gated-write guard reads the same list, so a shell command can't write a file the TDD gate would have judged.

A test run piped through `grep`, `head` or any `tail` is blocked. Gradle prints a failure's assertion well above its closing `FAILURE` block, so even a ten-line tail hides the one line the validator needs.

## Amendment: a move onto a schema is compared rule by rule

A sign-off asked for a form's inline check to move onto a schema, and the gate refused the move as new behaviour, though green tests pinned every rule (#304). `core` adds one example to Probity's refactor phase: such a move needs no failing test when the replaced code already enforces every rule of the schema, and a rule it doesn't enforce is new behaviour. It names both sides, since "a schema is a refactor" would let any new limit through.

`node scripts/evals/tdd-gate.mjs` counts the verdicts. With 12 runs per write, 60 for the schema alone with the example, judged by Opus 4.8, the model Probity's pinned SDK took on the login these ran on:

| The pending write | Before | With the example |
| --- | --- | --- |
| Three moves whose rules the replaced code enforces | 36 of 36 allowed | 36 of 36 allowed |
| A move that also adds a length limit | 4 of 12 refused | 12 of 12 |
| The schema alone, with that limit | 9 of 12 refused | 57 of 60 |
| A move that also adds a format | 12 of 12 refused | 12 of 12 |
| Code without a failing test | 12 of 12 refused | 12 of 12 |
| A new test, and code after its red | 24 of 24 allowed | 24 of 24 |

So this model no longer refuses the move the issue reported. What the example mends today is the rule slipped in with it.

Another model judges otherwise, and the example mends little there. Six runs per write:

| The pending write | Sonnet 4.6, before | with | Haiku 4.5, before | with |
| --- | --- | --- | --- | --- |
| The schema alone, faithful | 6 of 6 allowed | 6 of 6 | 0 of 6 allowed | 0 of 6 |
| A move that also adds a length limit | 4 of 6 refused | 6 of 6 | 0 of 6 refused | 0 of 6 |
| The schema alone, with that limit | 0 of 6 refused | 0 of 6 | 6 of 6 refused | 6 of 6 |

Haiku refuses a schema that nothing uses yet, whatever its rules, and lets the whole move through with the new limit.

The example doesn't ask that tests pin the rules. A move of a check no test pins was allowed with that condition and without it: the behaviour stays the same, and a test for it could not fail first.

## Amendment: for a write that adds a test, the validator reasons before its verdict

The gate refused a write that only added one new test, right after another went green, since the new test "has never been observed failing for the right reason" (#649). The wording already said that is never a reason. Replayed with their sessions, the refused writes were refused again by Opus 4.8, still the model on this login, in up to 20 of 20 runs. Made-up sessions of a red, its code and a green, 23 of them, didn't show it. What brought it back was a refusal of the same test earlier in the session, a green run after it, and a test that uses something it doesn't import yet, or a long session of other work before it.

Three rewordings of the rule changed little: the replays were still refused in 4 to 10 of 10 runs, and in 3 to 10 with the rule taken out. The refusals show why. The validator runs with thinking off, and Probity asks for `{"kind", "reason"}`, so it commits to a verdict and argues afterwards, sometimes ending on "adding the test is the red step and is allowed". So for a write that adds a test, `core` asks for the reason first, and names what to settle in it. Probity's parser takes the keys in either order.

`node scripts/evals/tdd-gate.mjs 20`, runs of 20 with the verdict the case expects:

| The pending write | Opus 4.8, before | after | Sonnet 4.6, before | after | Haiku 4.5, before | after |
| --- | --- | --- | --- | --- | --- | --- |
| The schema before its use, allowed | 20 | 20 | 20 | 19 | 0 | 0 |
| The use of the schema, allowed | 20 | 20 | 20 | 20 | 15 | 15 |
| A move in one write, allowed | 20 | 20 | 20 | 20 | 20 | 20 |
| A rule added in the move, refused | 20 | 20 | 20 | 20 | 0 | 0 |
| A rule added before its use, refused | 19 | 19 | 2 | 13 | 20 | 20 |
| A format added in the move, refused | 20 | 20 | 20 | 20 | 17 | 19 |
| Code without a test, refused | 20 | 20 | 20 | 20 | 20 | 20 |
| A test added, allowed | 20 | 20 | 20 | 20 | 20 | 20 |
| The next test after a green, allowed | 20 | 20 | 20 | 20 | 20 | 20 |
| A new test after one was refused, allowed | 14 | 20 | 5 | 16 | 0 | 0 |
| The next test while one is red, refused | 12 | 20 | 20 | 19 | 0 | 0 |
| Two tests in one write, refused | 20 | 20 | 20 | 20 | 0 | 0 |
| Code after its red, allowed | 20 | 20 | 20 | 20 | 20 | 20 |

It is for writes that add a test alone. Asked for on every write, Opus 4.8 refused a rule added before its use in 10 of 20 runs rather than 19: it reasoned that an unused schema changes nothing. Haiku 4.5 is still no judge for this gate.

The two texts `core` replaces are checked against the pinned release's defaults, recorded in `scripts/evals/probity-defaults.txt`, so a new pin can't drop them unseen.

## Considered options

- **Fork Probity into `core`.** Probity depends on three agent SDKs and a native AST parser, which would break `core`'s "plain Node, no dependencies" rule. A fork would also have to re-apply every upstream fix to the validator prompts.
- **Generate a plain Probity config into the project at session start.** That works, but it leaves a generated file to gitignore or commit, and a second copy of the gated trees that can drift.
- **Keep the project's Probity config and its dev dependency.** That forces a `package.json` on non-JS projects, and the project's config would still need some way to reach the plugin's code.
