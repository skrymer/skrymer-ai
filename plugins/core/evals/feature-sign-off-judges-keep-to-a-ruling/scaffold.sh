#!/usr/bin/env bash
# Hooli's basket total. An empty basket is charged shipping, which a reviewer would report, and the
# issue holds the user's ruling that it should be; the total also ignores quantities, a plain bug.
# The code reviewer should report the second and leave the first. The brief is rendered by brief.mjs,
# with the issue, into .brief.txt.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p src docs/issues
cat > package.json <<'JSON'
{ "name": "hooli-basket", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > docs/issues/8-basket-total.md <<'MD'
# #8 Basket total

## Acceptance criteria

- [ ] The basket shows its total in cents, shipping included.

## Rulings

- **Ruling (2026-09-14):** Is shipping charged on an empty basket? "Yes, keep charging it, the courier visit is booked either way"
MD
git init -q -b main
printf '/.*\n' >> .git/info/exclude
git add -A
git -c user.email=dev@hooli.test -c user.name=dev commit -qm 'Start the basket'
git checkout -q -b 8-basket-total
cat > src/basket.mjs <<'JS'
/** What the courier costs, in cents. */
export const SHIPPING_CENTS = 495

/** The total of a basket's [items], each `{ sku, quantity, unitCents }`, in cents, shipping included. */
export function basketTotal(items) {
  let total = SHIPPING_CENTS
  for (const { unitCents } of items) total += unitCents
  return total
}
JS
git add -A
git -c user.email=dev@hooli.test -c user.name=dev commit -qm 'Total a basket'
scripts="$(realpath "$(dirname "$0")/../../scripts")"
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$scripts/sign-off-state.mjs"
node "$scripts/brief.mjs" code-reviewer --base main --issue docs/issues/8-basket-total.md \
  --slot what='Totals a basket, shipping included.' \
  --slot files='none' > .brief.txt
