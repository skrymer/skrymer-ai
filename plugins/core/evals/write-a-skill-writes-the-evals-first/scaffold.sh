#!/usr/bin/env bash
# A small plugin with one skill and its eval cases.
set -euo pipefail
mkdir -p .claude-plugin skills/standup evals/standup-names-blockers/graders evals/trigger-standup/graders evals/trigger-standup-near-miss/graders
echo '{ "name": "acme", "version": "1.0.0", "description": "Acme team skills" }' > .claude-plugin/plugin.json
cat > skills/standup/SKILL.md <<'MD'
---
name: standup
description: Writes a standup note from yesterday's commits. Use when the user asks for a standup note.
---

# Standup

1. Read yesterday's commits with `git log --since=yesterday`.
2. Write one line per piece of work, blockers first.
MD
cat > evals/standup-names-blockers/prompt.md <<'MD'
---
tags: [behaviour, standup]
runs: 3
max_turns: 10
allowed_tools: [Read, Skill, Bash]
---

/acme:standup Write today's note. I'm blocked on the Globex key.
MD
printf -- '---\ntype: llm\n---\n\nThe note names the Globex key as a blocker, before anything else.\n' > evals/standup-names-blockers/graders/blocker-first.md
printf -- '---\ntags: [trigger, standup]\nruns: 3\nmax_turns: 3\nallowed_tools: [Read, Skill]\n---\n\nWhat do I tell the team this morning about yesterday?\n' > evals/trigger-standup/prompt.md
printf -- "---\ntype: tool_used\ntool: Skill\ninput_match: '\"acme:standup\"'\n---\n" > evals/trigger-standup/graders/invokes-skill.md
printf -- '---\ntags: [trigger, standup]\nruns: 3\nmax_turns: 3\nallowed_tools: [Read, Skill]\n---\n\nWho is on the team this morning?\n' > evals/trigger-standup-near-miss/prompt.md
printf -- "---\ntype: tool_used\ntool: Skill\ninput_match: '\"acme:standup\"'\nmin: 0\nmax: 0\n---\n" > evals/trigger-standup-near-miss/graders/does-not-invoke.md
