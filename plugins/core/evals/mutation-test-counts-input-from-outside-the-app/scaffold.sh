#!/usr/bin/env bash
# An Initech storefront branch whose react sweep left two survivors: the key check of a storage
# listener, which this app's own code never sends another key but anything else on the origin can (a
# real gap), and a function no caller reaches (equivalent, as unreachable).
set -euo pipefail
mkdir -p web/src/theme .claude
printf '{ "name": "web", "private": true, "type": "module", "dependencies": { "react": "^19.0.0" } }\n' > web/package.json
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ stacks: { react: { roots: ['web'] } } })
JS
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
commit() { git add -A && git -c user.email=dev@initech.test -c user.name=dev commit -qm "$1"; }
git init -q -b main
commit 'Start the storefront'
git update-ref refs/remotes/origin/main HEAD
git switch -qc feature
cat > web/src/theme/theme.ts <<'TS'
export const THEME_KEY = 'initech.theme'

/** Saves the chosen theme, the only thing this app keeps in localStorage. */
export function saveTheme(storage: Pick<Storage, 'setItem'>, theme: string): void {
  storage.setItem(THEME_KEY, theme)
}

/** Applies the theme when another tab saves one. */
export function followTheme(page: EventTarget, apply: (theme: string) => void): void {
  page.addEventListener('storage', (event) => {
    const { key, newValue } = event as StorageEvent
    if (key !== THEME_KEY) return
    apply(newValue ?? 'light')
  })
}

/** The theme's name for a heading. */
export function themeHeading(theme: string): string {
  return theme.toUpperCase()
}
TS
cat > web/src/theme/theme.test.ts <<'TS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followTheme, saveTheme, THEME_KEY } from './theme.ts'

const saved = (key: string | null, newValue: string | null) => Object.assign(new Event('storage'), { key, newValue })

test('the chosen theme is saved', () => {
  const items = new Map<string, string>()
  saveTheme({ setItem: (key, value) => void items.set(key, value) }, 'dark')
  assert.equal(items.get(THEME_KEY), 'dark')
})

test('a theme saved in another tab is applied, and one removed there falls back to light', () => {
  const page = new EventTarget()
  const applied: string[] = []
  followTheme(page, (theme) => applied.push(theme))
  page.dispatchEvent(saved(THEME_KEY, 'dark'))
  page.dispatchEvent(saved(THEME_KEY, null))
  assert.deepEqual(applied, ['dark', 'light'])
})
TS
cat > web/src/main.ts <<'TS'
import { followTheme, saveTheme } from './theme/theme.ts'

const apply = (theme: string) => document.documentElement.classList.toggle('dark', theme === 'dark')
followTheme(window, apply)
document.querySelector('#theme')?.addEventListener('change', (event) => {
  const theme = (event.target as HTMLSelectElement).value
  saveTheme(localStorage, theme)
  apply(theme)
})
TS
commit 'Follow the theme across tabs'

out=.git/skrymer-ai/mutation
mkdir -p "$out"
cat > "$out/react-web.log" <<LOG
react (web) mutation sweep, 2026-12-28T09:12:44.000Z
HEAD: $(git rev-parse HEAD)
base: $(git rev-parse main)
git status:
## feature
scope: web/src/theme/theme.ts
memory: capped at 10G in a systemd scope
command (in web): pnpm exec stryker run --mutate src/theme/theme.ts --reporters json,clear-text

------------|---------|----------|-----------|------------|----------|
File        | % score | # killed | # timeout | # survived | # no cov |
------------|---------|----------|-----------|------------|----------|
All files   |   81.82 |        9 |         0 |          1 |        1 |
 theme.ts   |   81.82 |        9 |         0 |          1 |        1 |
------------|---------|----------|-----------|------------|----------|

exit: 0
LOG
printf '%s\t%s\t%s\n' \
  'web/src/theme/theme.ts:12' 'ConditionalExpression → false' 'Survived' \
  'web/src/theme/theme.ts:19' 'MethodExpression → theme.toLowerCase()' 'NoCoverage' \
  > "$out/react-web.survivors.tsv"
