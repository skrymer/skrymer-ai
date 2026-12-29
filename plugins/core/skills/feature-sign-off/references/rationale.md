# Why the sign-off is shaped this way

The reasoning behind the rules in [SKILL.md](../SKILL.md), for when a gate's order or the fixed
core looks arbitrary and you are tempted to change it.

## The order is load-bearing

- **The build first, before any agent.** An agent spent on code that doesn't build is wasted, and
  `check` is minutes where the agents are tens of minutes.
- **Simplify first.** Judge the shipping code, not a draft.
- **Mutation once, after the batch's fixes.** Swept before the review, the code changed under it and each
  fix swept again: two thirds of one measured sign-off's agent time (ADR 0060). Swept after the first
  round, it measures code that has settled, and the second round reads the tests it adds.
- **The test weakening check before the judges.** Simplify edits tests too, so the
  check reads the tests as the judges will, and its rows are in the pack before any judge returns.
- **The reviewers side by side.** None edits anything, so running them back
  to back spends the shorter ones' wall-clock for nothing. The cost is that all judge pre-fix
  code, which the second round pays for.
- **One batch, before the first fix.** The walk-through and the break-it tester judge the same commit
  as the reviewers, so every finding is in before anything is edited. Run last, they found their
  bugs days after the first review, and each fix sent the change back through gates it had passed
  (ADR 0060).
- **The walk in an agent of its own, launched fresh each time.** Its turns are many and its output long, and in the
  conductor's context every later turn pays for them again. One continued after a fix would re-read its whole earlier walk each
  turn, and its message would pass neither the launch hook nor the brief check (ADR 0067).
- **Walk again what a fix reaches.** The code that ships is the code that was walked: a verdict
  recorded before a change counts for nothing until it is walked again, or carried with a reason the
  verdict auditor accepts. A charter's fail that a decision or a ruling settled is carried the same way: driven
  again, it is only reported again.
- **The third break-it tester starts from the fix.** Two have had the whole change by then, and one more mostly
  repeats what they found (ADR 0060).
- **Two rounds, then decide.** A judge asked for problems finds some every time, so a loop that ends when
  one finds none may never end. What is open after the second round is decided and logged for the user.
- **Resolutions after each round's fixes.** Once at the very end would find a defective fix last.

A project selects gates and cannot reorder them, because each position above depends on the one
before it.

## The fixed core

Each selectable gate presumes the change is wanted: simplify cleans it, code review hunts bugs
within it, design review holds its structure to the principles and the recorded architecture,
check-adrs holds it to the recorded decisions. The fixed core asks the questions none of
them does, which is why a project can't turn it off.

- **The test weakening check** asks whether the branch made its own tests easier to pass. The TDD
  gate judges each test write as it happens, but a deleted test, a skip or a loosened assertion
  passes every gate and makes the change look delivered, and capable agents do this more often,
  not less (ADR 0048). A script lists each before the judges, so no judge has to spot it in the
  diff, and it runs again after the fixes, so a fix can't do it either.
- **The adversary** asks whether the change should exist at all. Scoped to the premise and the
  choice of fix, it doesn't duplicate the code review.
- **The acceptance ledger** asks whether it is enough. A change can be sound, clean, well tested
  and true to every ADR, and deliver three of five criteria with every other gate green. The ledger
  enumerates its rows from the issue, not the diff, so a misread criterion can't hide.
- **The resolutions pass** reads the half of each finding the author settled alone: what it means,
  whether the fix holds, and whether a dismissal is true. Without it, the fixes are the
  least-reviewed code in the diff, written last and under the most pressure.
- **The conformance check** asks whether each step did what its own text says, across the whole
  instance. The gates judge the change; nothing else judges the run, so a step that skipped part
  of its contract passes unseen unless a later gate trips over it. A script checks the mechanical
  rules first and a fresh auditor the rest (ADR 0046). It runs after the push and never blocks it:
  a deviation is a lesson or an upstream issue, not a reason to hold back a change that passed. The
  script runs every time; the auditor once per skrymer-ai release, since what it judges is the
  workflow's text, which changes only then.
- **The retro** keeps the run's lessons. Left in the conversation, they die with it. It runs with the
  auditor, once per release and when the user asks.

## Fresh context, not a different model

A judge's neutrality comes from holding only its brief, not from running on another model. A fork
carries the author's whole reasoning, so a forked judge starts from the author's conclusion. A
fresh agent briefed with a defence is still narrowed by it: shown the author's reason, an agent
tends to answer whether that reason holds, rather than ask what the evidence says. That is why the
brief contract forbids defences, examples and yardsticks, and why a justification goes in as an
unattributed claim to test.

## Scripts do the bookkeeping

The plan, the scope and the build are scripts, so their output is the same every run and can be
quoted whole. When done by hand from prose recipes, half of one measured run's resolutions-pass
rejections were bookkeeping slips, not judgement calls.
