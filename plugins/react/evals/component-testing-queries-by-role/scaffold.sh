#!/usr/bin/env bash
# A tiny Vite + React app with a newsletter signup form and no tests yet. The form carries test
# ids and state classes a test shouldn't reach for. Dependencies are declared, not installed.
set -euo pipefail
mkdir -p src
cat > package.json <<'JSON'
{
  "name": "initech-newsletter",
  "private": true,
  "type": "module",
  "scripts": { "test": "vitest run" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": {
    "@testing-library/jest-dom": "^6.9.0",
    "@testing-library/react": "^16.3.0",
    "@testing-library/user-event": "^14.6.0",
    "@types/react": "^19.2.0",
    "@vitejs/plugin-react": "^5.1.0",
    "jsdom": "^27.0.0",
    "typescript": "^5.9.0",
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
cat > src/NewsletterSignup.tsx <<'TSX'
import { useState, type FormEvent } from 'react'

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** A newsletter signup: Subscribe is enabled once the email is valid, and a thank-you replaces the form. */
export function NewsletterSignup({ onSubscribe }: { onSubscribe: (email: string) => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [subscribed, setSubscribed] = useState(false)
  const valid = EMAIL.test(email)

  async function submit(event: FormEvent) {
    event.preventDefault()
    await onSubscribe(email)
    setSubscribed(true)
  }

  if (subscribed) return <p role="status">Thanks, you're subscribed.</p>
  return (
    <form aria-label="Newsletter" onSubmit={submit}>
      <label htmlFor="newsletter-email">Email</label>
      <input id="newsletter-email" data-testid="email-input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      <button type="submit" data-testid="subscribe-button" className={valid ? 'btn' : 'btn btn--disabled'} disabled={!valid}>
        Subscribe
      </button>
    </form>
  )
}
TSX
