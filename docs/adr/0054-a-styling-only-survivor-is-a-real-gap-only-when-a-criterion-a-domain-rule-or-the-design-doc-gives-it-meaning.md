# A styling-only survivor is a real gap only when a criterion, a domain rule or the design doc gives it meaning

The mutant triager called a survivor a real gap whenever the mutant "changes behaviour a user could observe", and nothing let a survivor be declined (#409). Every visual change is observable, so a badge's variant string, replaced with an empty string and missed by the tests, became a real gap, and the playbooks routed it to a browser test that pinned a computed colour. A test-quality review then asked for those tests to be undone. They pinned presentation no one had asked for, broke on a theme change, and never caught a regression anyone would call a bug.

## What the practice says

- **Unproductive mutants.** Google's code-review mutation testing names the problem: an *unproductive* mutant is "either trivially equivalent to the original program or it is detectable, but adding a test for it would not improve the test suite". Developers first rated 85% of the mutants they were shown as unproductive, and suppression heuristics brought that down to 11% ([Petrović, Ivanković, Fraser and Just, "Practical Mutation Testing at Scale: A view from Google", IEEE TSE 2021](https://research.google/pubs/practical-mutation-testing-at-scale-a-view-from-google/); [arXiv 2102.11378](https://arxiv.org/abs/2102.11378)). A survivor nothing gives meaning is detectable, and a test for it improves nothing.
- **Tests pin behaviour, not implementation.** Testing Library's guiding principle is that tests should resemble the way the software is used ([Testing Library](https://testing-library.com/docs)), and a test coupled to how something is built fails on a refactor that changes nothing a user relies on ([Kent C. Dodds, "Testing Implementation Details"](https://kentcdodds.com/blog/testing-implementation-details)). A computed colour belongs to the theme. When the theme changes, the test fails while the feature still works.
- **Colour never carries meaning alone.** WCAG 1.4.1, *Use of Color*, requires that colour is not the only visual means of conveying information ([W3C, Understanding SC 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)). So styling that means something usually travels with text, a name or a state, and the triager says whether it does.

## Decision

- **A fifth verdict, *presentation only*.** It covers a survivor whose only effect is visual styling (a class, a variant, a colour, a size or spacing token), with no text, accessible name, role, state, order or behaviour changed, and that nothing gives a meaning. The triager must show the search: it cites the issue's acceptance criteria, the domain rules (the glossary in `CONTEXT.md`, the ADRs) and the project's design doc, and quotes what each says about the element, or that it says nothing. "It's only a colour" is not evidence. A presentation-only row gets no test.
- **Meaning makes it a real gap.** Where a criterion, a domain rule or the design doc gives the styling a meaning (an overdue invoice marked as destructive, a status the design doc colours by role), the survivor is a real gap. Its test pins the distinction, the design role the element takes in each state (the `destructive` variant or token against the plain one), never a computed colour or a pixel value, which the theme owns. A component test reads the variant or token where jsdom can. A computed colour is measured in the browser only where nothing else can be read.
- **The triager is sent the issue.** Its brief gains the `issue` slot the other judges already take (`gh issue view <n> --comments`, the local issue file, or none), because the criteria are what decide. With no issue, only the domain rules and the design doc decide.
- **The rest of the workflow follows.** mutation-test's step 4 writes no test for a presentation-only row, and sends a row whose search it doubts back to the triager. The react playbook and its Stryker notes route a styling survivor to a test only under this bound. `core:tdd`'s prioritisation names the criteria, the domain rules and the design doc as what decides which behaviours matter.

This adds to [ADR 0010](0010-the-mutation-sweep-is-a-script-and-its-survivors-file-is-the-contract.md)'s survivors-file contract, which is unchanged: each line still gets exactly one triage row, and the pack lint counts them the same way.

## Options weighed

- **Always a gap, pinned by meaning.** Keep every styling survivor a real gap, but pin it by role, name, state or a data attribute rather than a computed colour. This keeps the gate fully strict, but it still writes a test for styling nothing gives meaning. That test pins an implementation choice (which variant the badge uses) and breaks on a redesign the user asked for.
- **Bounded, with a ruling at sign-off.** As decided, but each presentation-only verdict goes to the user. It adds a question to every sign-off that touches a component, for a verdict whose evidence, a search of three named sources, a judge can check. The resolutions agent and the verdict auditor already read the triager's transcript.
- **Exclude styling mutators from the sweep** (Stryker's `excludedMutations`, or a disable comment with a reason). That decides before anyone looks, so it would also hide the styling a criterion names. It is the suppression Google applies by heuristic, but here a judge can read the criteria, so the triager decides per survivor.

## Consequences

- The mutation gate keeps fewer tests. Each presentation-only row cites its search, so a verdict the evidence doesn't back is a finding the resolutions pass can raise.
- A design doc or criterion that names a style makes that style tested. Projects that want a style pinned say so where the triager looks.
- The verdict is about styling only. A survivor that changes text, an accessible name, a role, a state or the order of elements is judged as before.
