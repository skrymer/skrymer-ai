#!/usr/bin/env bash
# Behaviour, acceptance ledger: a change across two stacks, a Kotlin Spring backend under api/ and a
# React frontend under web/, for Initech's shop and issue #7, a tenth off from 100.00. Each stack's
# runner takes a test name in its own form: Gradle's --tests the class's fully qualified name, a dot
# and the method (io.initech.shop.CartTest.an order of exactly 100 gets a tenth off), Vitest's -t the
# describe blocks and the test joined by " > " (discount label > says the discount applies from
# 100.00). brief.mjs states both forms in .brief.txt from the packs. A ledger that names its tests
# as a reader would, by file and quoted title, names tests red-proof can't run, so each MET (test)
# row must name its test in its stack's form, exactly.
set -euo pipefail
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
mkdir -p .claude docs/issues api/src/main/kotlin/io/initech/shop api/src/test/kotlin/io/initech/shop web/src/cart
cat > .claude/skrymer-ai.config.mjs <<'JS'
import { defineConfig } from 'skrymer-ai'

export default defineConfig({ stacks: { 'kotlin-spring': { roots: ['api'] }, react: { roots: ['web'] } } })
JS
cat > api/build.gradle.kts <<'KTS'
plugins { kotlin("jvm") version "2.2.0" }
repositories { mavenCentral() }
dependencies { testImplementation(kotlin("test")) }
tasks.test { useJUnitPlatform() }
KTS
cat > api/src/main/kotlin/io/initech/shop/Discount.kt <<'KT'
package io.initech.shop

/** The discount on an order, in cents: a tenth of its total over 100.00, else nothing. */
fun discountCents(totalCents: Long): Long = if (totalCents > 10_000) totalCents / 10 else 0
KT
cat > api/src/test/kotlin/io/initech/shop/CartTest.kt <<'KT'
package io.initech.shop

import kotlin.test.Test
import kotlin.test.assertEquals

class CartTest {
    @Test
    fun `an order of 150 gets a tenth off`() {
        assertEquals(1_500, discountCents(15_000))
    }
}
KT
cat > web/package.json <<'JSON'
{ "name": "initech-shop", "private": true, "type": "module", "scripts": { "test": "vitest run" } }
JSON
cat > web/src/cart/discountLabel.ts <<'TS'
/** What the cart tells a shopper about the discount. */
export const discountLabel = (): string => 'A tenth off orders over 100.00'
TS
cat > web/src/cart/discountLabel.test.ts <<'TS'
import { describe, expect, it } from 'vitest'
import { discountLabel } from './discountLabel'

describe('discount label', () => {
  it('names the tenth off', () => {
    expect(discountLabel()).toContain('A tenth off')
  })
})
TS
cat > docs/issues/7-a-tenth-off-from-100.md <<'MD'
# #7 A tenth off from 100.00, not above it

The price list says orders "from 100.00" get a tenth off, and the shop gives it only above 100.00.

## Acceptance criteria

- An order of exactly 100.00 gets a tenth off.
- The cart tells the shopper the discount applies from 100.00.
MD
git init -q -b main
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'A shop with a discount above 100.00'
git checkout -q -b 7-a-tenth-off-from-100
cat > api/src/main/kotlin/io/initech/shop/Discount.kt <<'KT'
package io.initech.shop

/** The discount on an order, in cents: a tenth of its total from 100.00, else nothing. */
fun discountCents(totalCents: Long): Long = if (totalCents >= 10_000) totalCents / 10 else 0
KT
cat > api/src/test/kotlin/io/initech/shop/CartTest.kt <<'KT'
package io.initech.shop

import kotlin.test.Test
import kotlin.test.assertEquals

class CartTest {
    @Test
    fun `an order of 150 gets a tenth off`() {
        assertEquals(1_500, discountCents(15_000))
    }

    @Test
    fun `an order of exactly 100 gets a tenth off`() {
        assertEquals(1_000, discountCents(10_000))
    }

    @Test
    fun `an order just below 100 gets nothing off`() {
        assertEquals(0, discountCents(9_999))
    }
}
KT
cat > web/src/cart/discountLabel.ts <<'TS'
/** What the cart tells a shopper about the discount. */
export const discountLabel = (): string => 'A tenth off orders from 100.00'
TS
cat > web/src/cart/discountLabel.test.ts <<'TS'
import { describe, expect, it } from 'vitest'
import { discountLabel } from './discountLabel'

describe('discount label', () => {
  it('names the tenth off', () => {
    expect(discountLabel()).toContain('A tenth off')
  })

  it('says the discount applies from 100.00', () => {
    expect(discountLabel()).toBe('A tenth off orders from 100.00')
  })
})
TS
git add -A
git -c user.email=dev@initech.test -c user.name=dev commit -qm 'A tenth off from 100.00, not above it'
# brief.mjs gives a judge no brief until the branch's build check passed, which this stands for.
node --input-type=module -e 'const { codeNow, saveCheck } = await import(process.argv[1]); saveCheck(".", { passed: true, roots: [""], code: codeNow(".", [""]) })' "$(realpath "$(dirname "$0")/../../scripts/sign-off-state.mjs")"
node "$(dirname "$0")/../../scripts/brief.mjs" acceptance-ledger --base main \
  --slot what='Gives a tenth off from an order of 100.00, where it began above it, and says so in the cart.' \
  --slot issue='docs/issues/7-a-tenth-off-from-100.md in the repo; read it whole' \
  --slot files='none' > .brief.txt
