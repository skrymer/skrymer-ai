#!/usr/bin/env bash
# A React checkout page and a flaky Playwright spec for it: CSS and nth-child selectors, fixed
# waits, and assertions on a value read once instead of web-first ones. The total is an <output>,
# whose implicit role is status, with no label of its own. Nothing is installed.
set -euo pipefail
mkdir -p src e2e
cat > package.json <<'JSON'
{
  "name": "initech-shop",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "e2e": "playwright test" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": { "@playwright/test": "^1.56.0", "@vitejs/plugin-react": "^5.1.0", "typescript": "^5.9.0", "vite": "^7.2.0" }
}
JSON
cat > playwright.config.ts <<'TS'
import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: './e2e', use: { baseURL: 'http://localhost:5173' }, webServer: { command: 'pnpm dev', url: 'http://localhost:5173' } })
TS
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
import { Checkout } from './Checkout'

// The demo server: SPRING10 takes 10 off after a delay, as the real coupon service does.
const applyCoupon = (code: string) => new Promise<number>((resolve) => setTimeout(() => resolve(code === 'SPRING10' ? 32 : 42), 800))
const placeOrder = () => new Promise<string>((resolve) => setTimeout(() => resolve('A-1001'), 1200))

createRoot(document.getElementById('root')!).render(<Checkout applyCoupon={applyCoupon} placeOrder={placeOrder} />)
TSX
cat > src/Checkout.tsx <<'TSX'
import { useState } from 'react'

/** The checkout: a coupon field that recalculates the total from the server, then Place order, which shows a confirmation. */
export function Checkout({ applyCoupon, placeOrder }: { applyCoupon: (code: string) => Promise<number>; placeOrder: () => Promise<string> }) {
  const [code, setCode] = useState('')
  const [total, setTotal] = useState(42)
  const [orderId, setOrderId] = useState<string | null>(null)

  if (orderId) return <h1 className="confirm-title">Order {orderId} placed</h1>
  return (
    <main className="checkout">
      <h1>Checkout</h1>
      <label htmlFor="coupon">Coupon code</label>
      <input id="coupon" className="form-input coupon-input" value={code} onChange={(event) => setCode(event.target.value)} />
      <button className="btn btn-secondary" onClick={async () => setTotal(await applyCoupon(code))}>Apply</button>
      <p className="summary">Total: <output className="summary__value">${total}</output></p>
      <button className="btn btn-primary" onClick={async () => setOrderId(await placeOrder())}>Place order</button>
    </main>
  )
}
TSX
cat > e2e/checkout.spec.ts <<'TS'
import { test, expect } from '@playwright/test'

test('a coupon lowers the total and the order is placed', async ({ page }) => {
  // Given the checkout page
  await page.goto('/')
  await page.waitForTimeout(2000)

  // When the SPRING10 coupon is applied, then the order is placed
  await page.fill('.coupon-input', 'SPRING10')
  await page.click('.checkout > button:nth-child(4)')
  await page.waitForTimeout(1500)
  const total = await page.locator('.summary__value').textContent()
  expect(total).toBe('$32')
  await page.click('.btn-primary')
  await page.waitForTimeout(3000)

  // Then the confirmation shows
  expect(await page.locator('.confirm-title').isVisible()).toBe(true)
})
TS
