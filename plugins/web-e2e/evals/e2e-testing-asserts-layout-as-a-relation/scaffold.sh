#!/usr/bin/env bash
# A React timesheet page: a long list of entries and a Save bar fixed to the bottom on phones.
# The design doc gives the bar and the list pixel sizes; the criterion asks only that the bar stays
# on screen and never covers the last entry. The data comes from a local module, so no API is
# mocked. Nothing is installed.
set -euo pipefail
mkdir -p src e2e docs
cat > package.json <<'JSON'
{
  "name": "initech-timesheets",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "e2e": "playwright test" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": { "@playwright/test": "^1.56.0", "@vitejs/plugin-react": "^5.1.0", "typescript": "^5.9.0", "vite": "^7.2.0" }
}
JSON
cat > playwright.config.ts <<'TS'
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:5173' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: 'pnpm dev', url: 'http://localhost:5173' },
})
TS
cat > docs/design.md <<'MD'
# Initech timesheets design

On phones the Save bar is fixed to the bottom of the screen: 56px high, with 16px padding, full
width. The entries list is 360px wide on a phone, one entry per row.
MD
cat > index.html <<'HTML'
<!doctype html>
<html lang="en">
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
HTML
cat > src/main.tsx <<'TSX'
import { createRoot } from 'react-dom/client'
import './index.css'
import { Timesheet } from './Timesheet'

const entries = Array.from({ length: 30 }, (_, index) => ({ day: `Day ${index + 1}`, hours: 8 }))

createRoot(document.getElementById('root')!).render(<Timesheet entries={entries} onSave={() => {}} />)
TSX
cat > src/Timesheet.tsx <<'TSX'
type Entry = { day: string; hours: number }

/** A week's entries, one per row, and a Save bar that stays at the bottom of a phone's screen. */
export function Timesheet({ entries, onSave }: { entries: Entry[]; onSave: () => void }) {
  return (
    <main className="timesheet">
      <h1>Timesheet</h1>
      <ul aria-label="Entries" className="entries">
        {entries.map((entry) => (
          <li key={entry.day}>{entry.day}: {entry.hours}h</li>
        ))}
      </ul>
      <div role="toolbar" aria-label="Timesheet actions" className="save-bar">
        <button onClick={onSave}>Save</button>
      </div>
    </main>
  )
}
TSX
cat > src/index.css <<'CSS'
.entries { padding-bottom: 72px; }
@media (max-width: 600px) {
  .entries { width: 360px; }
  .save-bar { position: fixed; bottom: 0; left: 0; right: 0; height: 56px; padding: 0 16px; background: white; }
}
CSS
