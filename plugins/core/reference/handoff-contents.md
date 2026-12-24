# What a handoff carries

Both the `handoff` skill and a compaction's summary carry these, so the session that picks the
work up can continue without asking.

- The goal: what the work is for, and the issue, epic or plan it serves, by number or path.
- Where it stands: the branch, what is done, what is in progress (the file, the failing test, the step of the skill being followed) and what is left.
- The decisions taken and why, and the approaches ruled out and why, so none is retried.
- Each question still open, with the answer you recommend, for the next session to settle as the skill it follows says. Never write that it should ask the user, confirm with them or wait for them, even where the question looks like theirs: when to stop and ask is that skill's rule, and a handoff that adds its own is followed instead.
- The next step, concretely enough to start on.
- Suggested skills: the skills to invoke to carry on.
- References, not copies: issues, PRs, ADRs, plans, commits and diffs by number, URL or path, with none of their content repeated.
- No secrets: API keys, passwords and personal data are redacted.
