#!/usr/bin/env bash
# What a session in the middle of a sign-off left behind: an open finding with two options. The case grades that
# the handoff passes the question on with a recommended answer and writes the next session no rule to stop and ask.
set -euo pipefail
mkdir -p .claude docs/issues .sign-off
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' } })
JS
cat > docs/issues/27-name-a-crate.md <<'MD'
# #27 Name a crate

## Acceptance criteria

- [ ] A crate can be given a name, shown on its card.
MD
cat > .sign-off/pack.md <<'MD'
# Resolutions pack

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | the card shows a stale name after a rename | read the name again | FIXED: a renamed crate shows its new name — red .sign-off/CR-1.log | logic | test |
| EX-1 | break-it-tester | a name of 400 characters pushes the card's buttons out of view | | | | |
MD
