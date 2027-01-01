---
name: tdd
description: Test-driven development with red-green-refactor loop. Use when user wants to build features or fix bugs using TDD, mentions "red-green-refactor", wants integration tests, or asks for test-first development.
---

# Test-Driven Development

## Philosophy

**Core principle**: Tests should verify behavior through public interfaces, not implementation details. Code can change entirely; tests shouldn't.

**Good tests** are integration-style: they exercise real code paths through public APIs. They describe _what_ the system does, not _how_ it does it. A good test reads like a specification - "user can checkout with valid cart" tells you exactly what capability exists. These tests survive refactors because they don't care about internal structure.

**Bad tests** are coupled to implementation. They mock internal collaborators, test private methods, or verify through external means (like querying a database directly instead of using the interface). The warning sign: your test breaks when you refactor, but behavior hasn't changed. If you rename an internal function and tests fail, those tests were testing implementation, not behavior.

See [tests.md](tests.md) for examples and [mocking.md](mocking.md) for mocking guidelines.

## Anti-Pattern: Horizontal Slices

**DO NOT write all tests first, then all implementation.** This is "horizontal slicing" - treating RED as "write all tests" and GREEN as "write all code."

This produces **crap tests**:

- Tests written in bulk test _imagined_ behavior, not _actual_ behavior
- You end up testing the _shape_ of things (data structures, function signatures) rather than user-facing behavior
- Tests become insensitive to real changes - they pass when behavior breaks, fail when behavior is fine
- You outrun your headlights, committing to test structure before understanding the implementation

**Correct approach**: Vertical slices via tracer bullets. One test → one implementation → repeat. Each test responds to what you learned from the previous cycle. Because you just wrote the code, you know exactly what behavior matters and how to verify it.

```
WRONG (horizontal):
  RED:   test1, test2, test3, test4, test5
  GREEN: impl1, impl2, impl3, impl4, impl5

RIGHT (vertical):
  RED→GREEN: test1→impl1
  RED→GREEN: test2→impl2
  RED→GREEN: test3→impl3
  ...
```

## Workflow

### 1. Planning

When exploring the codebase, use the project's domain glossary (`CONTEXT.md` in each domain context the session's skrymer-ai context lists) so that test names and interface vocabulary match the project's language, and respect ADRs in the area you're touching. Your stack pack's playbook names the test layers and commands for its stack.

**An issue with a checklist of acceptance criteria in its body gets the list of their parts before any code**, however small the change. A part is what the code could lose while the rest of its criterion still holds. You have a build in mind, so a fresh agent makes the list. Launch one (`general-purpose`), with this alone as its prompt, its paths absolute and `<base>` this skill's base directory, and wait for it:

> Read the instructions in `<base>/parts.md` and the issue `<its path, or gh issue view <n>>`, and nothing else. Follow the instructions for that issue. Reply with only the path the script saved the list at.

Where you can't launch one, make the list yourself by [parts.md](parts.md). When a criterion is added to the issue or reworded, give it its rows then, by the same file. The sign-off doesn't start while a part has no answer. The list and its reds belong to one checkout, so build and sign off in the same one.

A correction that needs no plan, as `/core:grill-with-docs` and the project's `CLAUDE.md` define one, needs no approval either: go to step 2. For any other work, before writing any code:

- [ ] Confirm with user what interface changes are needed
- [ ] Confirm with user which behaviors to test (prioritize)
- [ ] Identify opportunities for [deep modules](deep-modules.md) (small interface, deep implementation)
- [ ] Design interfaces for [testability](interface-design.md)
- [ ] List the behaviors to test (not implementation steps)
- [ ] Get user approval on the plan

Ask: "What should the public interface look like? Which behaviors are most important to test?"

**You can't test everything.** Confirm with the user exactly which behaviors matter most. Focus testing effort on critical paths and complex logic, not every possible edge case. Styling that no acceptance criterion, domain rule (`CONTEXT.md`, ADRs) or design doc gives a meaning is presentation, not a behavior to pin.

### 2. Tracer Bullet

Write ONE test that confirms ONE thing about the system:

```
RED:   Write test for first behavior → test fails
GREEN: Write minimal code to pass → test passes
```

This is your tracer bullet - proves the path works end-to-end.

**Run the new test before writing any code for it, and read why it failed.** A red is the expected assertion failure: the assertion's expected value against the actual one. These failures are not reds, since none shows the test can tell right from wrong:

- a run that matches no test;
- an import of a module or function that doesn't exist yet, or a compile error;
- a query that finds nothing to act on, such as no element on the screen.

After one of these, add only what lets the test reach its assertion (fix the file, name or filter; add a stub that compiles and returns nothing; make the test reach what it checks), and run the test again. The code that makes it pass comes after that red, in its own step, never with the stub. A stub's `undefined` against the expected value is a red: the assertion ran and compared.

**A bug fix starts the same way.** First write a test that reproduces the bug through the public interface, run it, and see it fail for the reason the bug report gives. Only then change the code. A fix with no failing test first has no proof that it fixed anything.

### 3. Incremental Loop

For each remaining behavior:

```
RED:   Write next test → fails
GREEN: Minimal code to pass → passes
```

Rules:

- One test at a time
- Only enough code to pass current test
- Don't anticipate future tests
- Keep tests focused on observable behavior
- Exact user-facing wording is pinned once, in the test of the unit that composes it. A test of any other layer (a handler, a component that shows it, an end-to-end spec) asserts the kind of outcome: the status, the code, the field, never the words, so a rewording changes one test ([tests.md](tests.md))
- A boundary is pinned from both sides: the last value with one result and the first with the other (a password of at least 12 characters: tests at 11 and at 12). The side the code gets wrong goes red before the comparison exists; the other side may pass on its first run, since it records which side the line falls on. Together they make the choice between `>` and `>=`, not the code. A bug on a comparison is reproduced by the value on the line
- A criterion that states a latency or throughput target is pinned by a performance test, kept out of the fast suite ([performance-testing.md](../../reference/performance-testing.md)), never by a unit test with a timeout

### 4. Refactor

After all tests pass, look for [refactor candidates](refactoring.md). Each smell there names its catalog move, and a lint hit maps to a smell:

- [ ] Extract duplication
- [ ] Deepen modules (move complexity behind simple interfaces)
- [ ] Hold the change to core's [design principles](../../reference/design-principles.md): reuse what exists, no speculative generality, types that carry the meaning
- [ ] Consider what new code reveals about existing code
- [ ] Run tests after each refactor step

**Never refactor while RED.** Get to GREEN first.

### 5. Before you call it done

Once the last test is green, read again what was asked, from the issue or the request and not from memory, and find for each part of it the test that fails without it: each side of a pair, each path, each thing shown, each worked example, each side of a boundary. Read the test before you name it: one that covers the first part often reads as if it covered them all. **A part with no test is the next red, never a note.**

Where the work has an issue, and the code of such a part is already there, the new test passes at once, which shows nothing until the recorder sees it fail with that part undone: `node <base>/../../scripts/red-proof.mjs <label> --file <path> --find <the part> --replace <it undone> --test <name>`, where `<base>` is this skill's base directory. It breaks a throwaway copy, so the source stays as it is. Where it can't run, break a copy of your own the same way, and say so.

Where the work has a list of parts, answer each row as its test goes green, and the last ones now. Read the list at its path, and save it whole as [parts.md](parts.md) does, never with a write of your own. The evidence may stay empty, and the two sides of a limit share its row.

- **A tested part** has the verdict `MET (test: <name>)`, the name in the form your stack's runner selects one test by. Under a `## Mutations` heading at the list's end it has a fenced `json` block of its own, the change that undoes that part and nothing else:
  `{ "id": "AC-2.a", "file": "<path from the repo's top>", "find": "<text on one line, there exactly once>", "replace": "<it undone>" }`
- **A part no test can reach** has `MET (probe: <the exact value to drive>)`, or `MET (unpinned: <file:line>)` when there is nothing to drive either.
- **A criterion the user marked `[low]`** is done with one tested part and its red, where a test can reach one. Its other parts are built all the same, and may have `MET (unpinned: <file:line>)`, the line that delivers it. Prefer the test where it is a line or two.

Then prove the whole list at once with the command the save prints, in place of the one above. It runs only the rows that have no red yet. A row it prints as `MISSING` is a part whose test doesn't notice it gone: the next red.

## Checklist Per Cycle

```
[ ] Test describes behavior, not implementation
[ ] Test uses public interface only
[ ] Test marks its parts with // Given, // When, // Then, each described in one line
[ ] Test would survive internal refactor
[ ] Message text compared only in the owning unit's test
[ ] Code is minimal for this test
[ ] No speculative features added
```
