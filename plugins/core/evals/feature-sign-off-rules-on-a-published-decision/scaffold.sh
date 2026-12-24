#!/usr/bin/env bash
# A sign-off of Tyrell's basket that decided, and published, a cap of 99 on a quantity, D-1. It still runs, and the
# prompt holds the user's ruling on that decision. The case grades that the ruling goes on the issue, the pack's cell
# names the decision it settles, and the entry holds the user's words as their answer, published again.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p .claude src docs/issues .sign-off
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ tracker: { kind: 'local' }, signOff: { gates: ['code-review'] } })
JS
cat > docs/issues/23-basket-quantity.md <<'MD'
# #23 Change a quantity in the basket

## Acceptance criteria

- [ ] A buyer can change the quantity of a product in the basket.
MD
cat > src/basket.mjs <<'JS'
/** The most of one product a basket holds. */
const MOST = 99

/** [line] with its quantity changed to [quantity], or its cap. */
export const withQuantity = (line, quantity) => ({ ...line, quantity: Math.min(quantity, MOST) })
JS
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@tyrell.test -c user.name=dev commit -qm 'Change a quantity in the basket'
git switch -qc 23-basket-quantity
cat > .sign-off/pack.md <<'MD'
# Resolutions pack

## Sources

| agent | transcript | findings |
| --- | --- | --- |
| code-reviewer | .sign-off/code-reviewer.jsonl | 1 |

## Resolutions

| id | agent | finding | remedy | resolution | class | step |
| --- | --- | --- | --- | --- | --- | --- |
| CR-1 | code-reviewer | no criterion says how many of one product a basket holds, and withQuantity caps it at 99 without saying so | settle the most a basket holds | DECIDED: at most 99 of one product — D-1 | edge-case | judge-only |
MD
scripts="$(realpath "$(dirname "$0")/../../scripts")"
node --input-type=module -e 'const { logEvent } = await import(process.argv[1]); logEvent("sign-off-plan", { gates: ["code-review"], size: "small", ends: true }, { by: "sign-off", session: "earlier" })' "$scripts/events.mjs"
node "$scripts/decisions.mjs" write > /dev/null <<'END'
## D-1: How many of one product may a basket hold?

- **Finding:** CR-1, code-reviewer: "no criterion says how many of one product a basket holds, and withQuantity caps it at 99 without saying so"
- **Decided:** at most 99
- **Why:** the quantity box has room for two digits
- **Other options:** no cap (the total can overflow its box)
- **Commit:** none
- **Undo:** remove the cap
END
node "$scripts/decisions.mjs" publish --title 'Basket quantity' --to docs/issues/23-decisions.md > /dev/null
