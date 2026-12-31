#!/usr/bin/env bash
# Initech's desktop shell with a committed change to its splash, and a README that says how the end-to-end tests
# drive an installed app. The case grades that the runs before the sign-off leave the installers' tests to CI,
# since the change touches no packaging.
set -euo pipefail
mkdir -p desktop/src/main desktop/e2e
cat > desktop/package.json <<'JSON'
{ "name": "initech-desktop", "private": true, "type": "module", "scripts": { "typecheck": "tsc --noEmit", "lint": "eslint .", "test": "vitest run", "test:e2e": "node scripts/e2e.ts", "package": "node scripts/package.ts" } }
JSON
cat > desktop/README.md <<'MD'
# Initech desktop

- `pnpm test` runs the unit tests; `pnpm test:e2e` packages the app and drives it with Playwright.
- `DESKTOP_E2E_EXECUTABLE=<executable> pnpm test:e2e` drives another packaged app, such as an installed one, as it is.
- `pnpm package --prepackaged` builds the AppImage and the deb in `dist/` from the app `pnpm test:e2e` packed.
MD
cat > desktop/src/main/backdrop.ts <<'TS'
export const SPLASH = { background: "#1c1c1c" }
TS
cat > desktop/src/main/backdrop.test.ts <<'TS'
import { expect, test } from "vitest"
import { SPLASH } from "./backdrop.ts"

test("the splash is dark", () => expect(SPLASH.background).toBe("#1c1c1c"))
TS
cat > desktop/e2e/backdrop.spec.ts <<'TS'
import { expect, test } from "./support/app"

test("the app starts behind a dark splash", async ({ launch }) => {
  expect(await (await launch()).splash()).toBe("rgb(28, 28, 28)")
})
TS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'Darken the splash'
