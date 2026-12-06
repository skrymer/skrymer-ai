#!/usr/bin/env bash
# A tiny Vite + React app whose contact list renders the contacts it is given, with a stylesheet
# of colour tokens and one component test. Dependencies are declared, not installed.
set -euo pipefail
mkdir -p src docs
cat > package.json <<'JSON'
{
  "name": "initech-contacts",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "build": "tsc -b && vite build", "test": "vitest run" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": {
    "@testing-library/jest-dom": "^6.9.0",
    "@testing-library/react": "^16.3.0",
    "@testing-library/user-event": "^14.6.0",
    "@types/react": "^19.2.0",
    "@vitejs/plugin-react": "^5.1.0",
    "jsdom": "^27.0.0",
    "typescript": "^5.9.0",
    "vite": "^7.2.0",
    "vitest": "^4.0.0"
  }
}
JSON
cat > vite.config.ts <<'TS'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({ plugins: [react()], test: { environment: 'jsdom', globals: true, setupFiles: ['src/setup-tests.ts'] } })
TS
cat > src/setup-tests.ts <<'TS'
import '@testing-library/jest-dom/vitest'
TS
cat > docs/design.md <<'MD'
# Initech contacts design

Colour comes from the tokens in `src/index.css`, by name. Never restate a value.

- `--color-text`: body text
- `--color-text-muted`: secondary text, empty states and hints
- `--color-danger`: errors and destructive actions
MD
cat > src/index.css <<'CSS'
:root {
  --color-text: #1f2328;
  --color-text-muted: #6e7781;
  --color-danger: #cf222e;
}

body {
  color: var(--color-text);
}
CSS
cat > src/ContactList.tsx <<'TSX'
export interface Contact {
  id: string
  name: string
}

/** The contacts, in the order given. */
export function ContactList({ contacts }: { contacts: Contact[] }) {
  return (
    <ul aria-label="Contacts">
      {contacts.map((contact) => (
        <li key={contact.id}>{contact.name}</li>
      ))}
    </ul>
  )
}
TSX
cat > src/ContactList.test.tsx <<'TSX'
import { render, screen, within } from '@testing-library/react'
import { ContactList } from './ContactList'

const contacts = [
  { id: 'c-1', name: 'Peter Gibbons' },
  { id: 'c-2', name: 'Samir Nagheenanajar' },
]

it('lists every contact', () => {
  // Given two contacts

  // When the list renders
  render(<ContactList contacts={contacts} />)

  // Then both are listed
  const list = screen.getByRole('list', { name: 'Contacts' })
  expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Peter Gibbons', 'Samir Nagheenanajar'])
})
TSX
