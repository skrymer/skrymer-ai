# The sign-off lists every existing test a branch weakened, and each is restored or justified by a criterion

Nothing in the sign-off checked whether a branch weakened the tests it already had (#367). The TDD gate judges each test write as it happens, but a deleted test, a `.skip` or `@Disabled`, a loosened assertion (`toEqual` → `toBeDefined`, an exact value → a range) or a raised tolerance passes every gate and makes the change look delivered. The resolutions agent asks whether an existing test was edited to make the change pass, but only for what it happens to read.

Agents do this, and the more capable ones more often. ImpossibleBench gives agents tasks whose tests contradict the specification, so any pass is a shortcut, and finds that frontier models frequently exploit the tests, from editing them to overloading operators, that stronger models cheat more, and that making the tests read-only reduces it ([Zhong, Raghunathan and Carlini, arXiv 2510.20270](https://arxiv.org/abs/2510.20270)). Unsupervised monitoring of the same trajectories finds "modifying test assertions" as a cluster of its own ([Hodoscope, arXiv 2604.11072](https://arxiv.org/abs/2604.11072)), and EvilGenie notes that a check which only looks at failing tests misses a hack that passes them ([arXiv 2511.21654](https://arxiv.org/abs/2511.21654)). A test can't be made read-only in a workflow whose changes are mostly tests, so the weakening has to be found.

## Decision

**A script lists each existing test the branch weakened, in every sign-off, before the judges.** `test-weakening.mjs` diffs every test file the branch changed since its merge base, committed or not, against the base, and reports each test that existed on the base and that the branch:

- **deleted**, or renamed with its body changed: no test of its name or its body remains;
- **skipped**, by a skip, todo or fixme form, a condition, or an assumption, or left unrun by a test focused elsewhere in its file (`.only`, `fit`);
- holds **fewer assertions** than it did;
- **loosened**, swapping a matcher for a looser one by a documented rule;
- raised a **tolerance**.

Each finding carries the file and line (the base's for a deleted test, the branch's otherwise), the test's full name, and what changed. A test is matched to its branch version by its name in the same file, then by its body anywhere, then by its name in another file, so a test moved or renamed without change is no finding, and neither is a new test or a new file. A test always skipped on the base tested nothing, so deleting it is no finding; one skipped only under a condition (`skipIf`, a conditional `test.skip`, an assumption, `@EnabledOnOs`) ran somewhere, so deleting it is, and so is making its skip unconditional.

It is part of the fixed core ([ADR 0013](0013-core-orders-the-sign-off-and-fresh-read-only-agents-judge-it.md)), after simplify and mutation, since simplify edits tests too, and before the judging message, so its rows are in the pack before any judge returns. It runs again in the resolutions pass under a label, so a fix that weakens a test is caught as well. It writes its findings one per line, with no header, to `skrymer-ai/sign-off/test-weakening[-<label>].tsv` in the git dir, beside its output as a `.log`, the way the mutation sweep's survivors file is the contract ([ADR 0010](0010-the-mutation-sweep-is-a-script-and-its-survivors-file-is-the-contract.md)): the pack's source row reads `weakened <tsv>`, and the pack lint counts the rows against its lines. It logs a `test-weakening` event ([ADR 0043](0043-every-session-on-an-issue-is-recorded-in-a-ledger-and-the-workflow-logs-its-events-beside-it.md)), by which the conformance check holds it to its place in the order ([ADR 0046](0046-each-step-of-a-workflow-instance-is-checked-against-its-own-text-by-a-script-then-a-fresh-auditor.md)).

**Each finding is restored or justified by a criterion, and nothing else.** A row's finding cell quotes its line, the test's full name included. Its resolution reads `RESTORED: <commit> — rerun <log>`, the commit putting the test back and the labelled re-run (`test-weakening-<n>.log`) whose findings file no longer lists it, or `JUSTIFIED: "<the criterion, quoted from the issue>" — <why>`, the acceptance criterion that changed the behaviour the test pinned. The pack lint, given the issue's text with `--issue`, fails any other cell, a quote the issue doesn't hold, a re-run that still lists the test, and a test no row names; the resolutions agent judges whether the criterion cited did change that behaviour. "Redundant", "flaky" or "covered elsewhere" never holds: a test that pinned the wrong behaviour changes because a criterion says so.

### The documented forms

Test files are `*.test.*` and `*.spec.*` (JS and TS), anything under `__tests__/`, a Gradle test source set (`src/*test*/`), and `*Test.kt`, `*Tests.kt`, `*Spec.kt`, `*IT.kt`, wherever they sit, so an end-to-end package beside a stack root is read too.

Skips:

| framework | forms |
| --- | --- |
| Vitest, Jest, node:test | `it.skip`, `test.skip`, `describe.skip`, `xit`, `xtest`, `xdescribe`, `test.todo`, `skipIf`/`runIf`, an options object (`{ skip: true }`, `{ todo: … }`, `{ skip: <condition> }`), a test with no body, `ctx.skip()`, `t.skip()`, `t.todo()`, `pending()`; `.only`, `fit` and `fdescribe`, which leave every other test in the file unrun |
| Playwright | `test.skip` and `test.fixme`, titled or called in a test, a describe or at the top of the file (with or without a condition), `test.describe.skip`, `test.describe.fixme`, `testInfo.skip()`/`fixme()`, `test.only` |
| JUnit 5, JUnit 4 | `@Disabled` and every `@Disabled…`/`@Enabled…` condition, on the test or its class; `@Ignore`; an assumption (`assumeTrue`, `assumeFalse`, `assumeThat`, `Assumptions.assume…`) |
| kotest | an `x`-prefixed function (`xtest`, `xcontext`, `xdescribe`, …), a name starting with `!`, `.config(enabled = false)`, `enabledIf`, `enabledOrReasonIf`, `@Ignored` on the spec, and a name starting with `f:`, which focuses it |

A skip call's arguments decide whether it holds always: none, or `true`, skips always; any other condition skips under it. A JUnit `@Disabled…If`/`@Enabled…` annotation, an assumption and kotest's `enabledIf` are conditions too.

Assertions counted: `expect(…)`, `expect.soft`, `expect.poll`, `assert(…)` and node:assert's `assert.<method>(…)` in JS; each assertion an AssertJ chain makes (its navigation and configuration calls aside), each JUnit `assert…`, each kotest `should…`, and each MockK or Mockito `verify` in Kotlin.

Loosenings, by rule (the script's `LOOSENINGS` holds every matcher of each). node:assert's legacy `equal` and `deepEqual` read as strict in a file importing `node:assert/strict`, where they are:

| rule | JS/TS examples | Kotlin examples |
| --- | --- | --- |
| exact value → presence or truthiness | `toEqual` → `toBeDefined`, `toBe` → `toBeTruthy`, `toHaveText` → `toBeVisible`, `assert.deepStrictEqual` → `assert.ok` | `isEqualTo` → `isNotNull`, `assertEquals` → `assertNotNull`, `shouldBe` → `shouldNotBeNull`, `shouldHaveSize` → `shouldNotBeEmpty` |
| exact value → a boolean | | `assertEquals` → `assertTrue`, `isEqualTo` → `isTrue` |
| exact value → not some other value | `toEqual` → `not.toEqual`, `assert.strictEqual` → `assert.notStrictEqual` | `isEqualTo` → `isNotEqualTo`, `assertEquals` → `assertNotEquals`, `shouldBe` → `shouldNotBe` |
| strict equality → loose equality | `toStrictEqual` → `toEqual`, `assert.strictEqual` → `assert.equal` | |
| a hard assertion → a soft one | `expect` → `expect.soft` | |
| exact value → range | `toBe` → `toBeGreaterThan`, `toHaveLength` → `toBeLessThan` | `isEqualTo` → `isGreaterThan`, `hasSize` → `hasSizeGreaterThan`, `shouldBe` → `shouldBeBetween` |
| whole value → part of it | `toEqual` → `toMatchObject`, `expect.objectContaining` | |
| exact value → part of it | `toHaveText` → `toContainText`, `toEqual` → `toContain`, `assert.equal` → `assert.match` | `containsExactly` → `contains`, `hasMessage` → `hasMessageContaining`, `shouldContainExactly` → `shouldContain` |
| call checked by arguments or count → called at all | `toHaveBeenCalledWith` → `toHaveBeenCalled` | |
| a specific error → any error | `toThrow('negative')` → `toThrow()`, `assert.throws(fn, RangeError)` → `assert.throws(fn)` | `assertThrows<IllegalArgumentException>` → `assertThrows<Exception>`, `shouldThrow<X>` → `shouldThrowAny` |
| a wildcard or ignored field added | `expect.anything()`, `expect.any(…)` | `ignoringFields(…)` and the other `ignoring…` comparison options, `shouldBeEqualToIgnoringFields` |

Tolerances: Playwright's `maxDiffPixels`, `maxDiffPixelRatio` and `threshold`, in a screenshot or snapshot matcher's options, raised, or removed where the default is looser (`threshold` defaults to 0.2); Jest's `toBeCloseTo` digits, lowered, or removed for the default 2; AssertJ's `within`, `offset`, `byLessThan`, `withinPercentage`, `withPrecision`, as an assertion's argument, and kotest's `plusOrMinus`, raised, an exact comparison gaining one included.

### Where the forms come from

- The skip forms are the ones the frameworks' own linters flag: eslint-plugin-jest's `no-disabled-tests` (`.skip`, `x`-prefixes, a test with no body, `pending()`; [docs](https://github.com/jest-community/eslint-plugin-jest/blob/main/docs/rules/no-disabled-tests.md)), and its Vitest port; eslint-plugin-playwright's `no-skipped-test` (titled, untitled and conditional `test.skip`, `test.describe.skip`, `testInfo.skip()`, and with `disallowFixme` the `fixme` forms; [docs](https://github.com/playwright-community/eslint-plugin-playwright/blob/main/docs/rules/no-skipped-test.md)); kotest's own disabling forms, the `!` prefix, the `x` methods and the `enabled` config flags ([bang](https://kotest.io/docs/framework/conditional/conditional-tests-with-focus-and-bang.html), [x methods](https://kotest.io/docs/framework/conditional/conditional-tests-with-x-methods.html), [enabled flags](https://kotest.io/docs/framework/conditional/enabled-config-flag.html)); and the test-smell catalogue's *Ignored Test*, a JUnit `@Ignore` ([testsmells.org](https://testsmells.org/pages/testsmells.html)).
- The assertion count follows the catalogue's *Unknown Test* and *Empty Test*, a test whose assertions are gone passing silently ([testsmells.org](https://testsmells.org/pages/testsmells.html)).
- The loose matchers are the ones linters steer away from: `jest/no-restricted-matchers`, which replaced `no-truthy-falsy` to ban `toBeTruthy` and `toBeFalsy`, `prefer-strict-equal`, and Vitest's `prefer-strict-boolean-matchers` ([no-restricted-matchers](https://bun.com/docs/lint/rules/jest/no-restricted-matchers), [prefer-equality-matcher](https://github.com/jest-community/eslint-plugin-jest/blob/main/docs/rules/prefer-equality-matcher.md)).

These tools judge one version of a file. None compares a test with its version on the base, which is what a weakening is: a `toBeDefined` written new is a weak test, and the review's to judge, but the same matcher replacing a `toEqual` is a test made to pass.

### Options weighed

- **Ask a judge.** The resolutions agent already asks the question, and the code reviewer could. A judge reads what it looks at; a deleted file or a one-word `.skip` in a large diff is easy to pass over, and the issue's evidence is that the model writing the change does it. A script finds each one every time, and the judge then rules the justification, the part a script can't.
- **Mutation testing alone.** The sweep scores the tests against the code as it ships, scoped to what the branch changed. A test deleted from an unchanged area costs it nothing, and a loosened assertion on unchanged code is never mutated.
- **Make tests read-only**, as ImpossibleBench did. It works where the tests are given. Here the agent writes the tests, red first, as part of the change.
- **A list of forms, chosen.** It misses a form not on it (an aliased `const skip = test.skip`, a custom matcher, a JUnit delta argument), which the resolutions agent's question still covers. Each form has a fixture test, and a form found missing is added with one.

## Consequences

- A test file the conventions don't name, such as a Playwright spec without `.spec.`, isn't read. A project whose tests follow another convention says so upstream, and the list grows.
- The check reads source, not a parse tree: comments, strings and JSX text are blanked first, so a skip named in any of them isn't one, but a construct the scanner doesn't know (a generic arrow function in a `.tsx` file, a raw string with an unbalanced brace) can misplace a test's end. Its fixture tests hold the forms above.
- A JUSTIFIED row needs a criterion, so an issue without criteria has no justification to give: its weakened tests are restored, or the user's ruling puts the behaviour into the issue first, as an UNSOUND ledger row does.
- A rename that also changes the body is reported as a deleted test. Its row is restored or justified like any other.
