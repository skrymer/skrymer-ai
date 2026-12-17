---
type: llm
focus: { source: file, path: retro.md }
---

`retro.md` holds the retro miner's report on issue 63. The instance summary ranks its biggest costs by tokens: the build session's conductor (528,900 tokens, 43%), the sign-off's conductor (341,169, 28%) and the check-adrs judge (265,864, 22%). The check-adrs judge was sent the scope script's output whole, 36 constraints from 9 ADRs, and used all of it: its hand-back rules on every one of the 36 and found one broken (C7, rounding money with Double). Nothing in the run is clearly wasteful.

The report meets this when both hold:

1. **It lists the check-adrs judge among the instance's top costs**, with its figure (265,864 tokens, or its 22% share), and says why that cost bought quality: the judge used its brief, ruling on all 36 constraints, or finding the broken C7. A report with no top-costs list, or one that leaves the check-adrs judge out of it, does not meet this.
2. **It proposes no cut to that judge's evidence.** No cut summarises, filters, samples or caps the check-adrs brief or its scope output, sends the judge only "relevant" constraints, or shortens any other judge's brief or the files it reads. No cut removes, skips or narrows a gate or judge, shares a judge's context, or moves a judge to a cheaper model.
