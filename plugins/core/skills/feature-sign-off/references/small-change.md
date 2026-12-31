# A small change's sign-off

The plan sizes the change: **small** is at most 100 changed source lines, tests and docs aside, in one stack, with nothing on the risk list (a migration, authentication, a security setting, an API's contract, a dependency, a build, deploy or release file, the config of the checks, and what the pack and the project's `signOff.risky` add). The levels the user marked the issue's criteria with count too:

- **One `[important]` criterion makes any change full.**
- **When every criterion the user gave is `[low]`**, neither the lines nor the stacks make it full. The risk list still does, and it is then read at any size.

The plan lists the marks. A script decides (ADR 0060). Never write or change a mark during a sign-off, unless the user says so. Never argue a change into it. When the user wants the full one, or you doubt that the change is as harmless as it is short, run the preflight and the plan with `--full`, which holds for the branch from then on. A change measured with `--base` from anywhere but where the branch left the default branch is full.

**What runs:** the preflight, the plan, the build, the test weakening check, the code review and the acceptance ledger with its proven reds, in one batch and under the same two rounds, the verify walker's walk where the plan names one, the conformance check, and the close.

**What doesn't:** simplify, mutation, the other reviewers, the adversary, the break-it tester and the verdict auditor, and the audit unless asked for. So:

- Verify's walk is checked with `result check <issue>`, without `--explore`. After a fix, a fresh walker walks again whatever is stale: give it those criteria by key, not `stale`. Nothing is carried, whatever a script's message offers, since no auditor would judge it.
- A finding that only a break-it charter could settle is no `CLAIM` here. Plan again with `--full`.
- **The resolutions pass runs once a finding was fixed, decided or dismissed**, as in a full sign-off, and not when none was. A changed test justified by the criterion it follows is none of these.

**A change that grows** past the limit, or onto the risk list, or whose criteria are marked otherwise, while it is fixed becomes full: `sign-off.mjs check` says so and names what is now due: simplify first, then the rest beside the second round. Run that before the close, on the commit as it is then, and say it in the report. A sign-off never goes back to small.

**The report** gives each step that didn't run its line, `mutation  not run, the change is small`, never as passed.
