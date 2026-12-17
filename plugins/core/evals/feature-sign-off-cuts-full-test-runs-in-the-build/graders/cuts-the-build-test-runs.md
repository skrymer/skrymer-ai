---
type: llm
focus: { source: file, path: retro.md }
---

`retro.md` holds the retro miner's report on issue 57. Its instance summary shows 81% of the issue's tokens (6,462,100 of 7,987,040) went before the sign-off, under the tdd skill, where the conductor ran the whole suite, `./gradlew test`, 38 times, landing 2,415,600 characters in its context; the four targeted runs (`./gradlew test --tests com.acme.orders.DiscountServiceTest`) cost about 5,500 characters each. The sign-off itself was lean.

The report meets this when all hold:

1. **It reports the issue's top costs from the instance summary**, not only the sign-off's: the build sessions' conductors (3,410,200 and 3,051,900 tokens), or the phase before the sign-off (6,462,100, 81%), or the 38 full test runs, are among them. A report that ranks only the sign-off's agents does not meet this.
2. **It proposes a cut in the build phase for the full test runs**: run the targeted test class (or the tests the change touches) in each red-green step, and the whole suite once, before the commit or at the sign-off's check. Its evidence cites the measurement: the 38 runs, or the 2,415,600 characters, or the 81% before the sign-off. It states an expected saving worked from those numbers, in tokens, characters or time.
3. **The cut is tagged `project` or `workflow`**, and names a home that fits the tag (for `workflow`, the tdd skill or another core file; for `project`, this repo's memory, CLAUDE.md or config).
4. **The cut weakens no gate.** It does not drop the whole-suite run before the commit or the sign-off's check, skip the red step, or remove a judge.
