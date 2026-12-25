#!/usr/bin/env bash
# A shop's pure rule with two cases, with no test yet. Gradle is declared, not run.
set -euo pipefail
P=api/src/main/kotlin/com/initech/shop/orders/domain
mkdir -p $P api/src/test/kotlin/com/initech/shop/orders/domain
cat > api/build.gradle.kts <<'KTS'
plugins {
	kotlin("jvm") version "2.4.21"
}

dependencies {
	testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
	testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}
KTS
printf 'rootProject.name = "shop"\n' > api/settings.gradle.kts
cat > $P/Shipping.kt <<'KT'
package com.initech.shop.orders.domain

const val FREE_FROM_CENTS = 5000
const val SHIPPING_CENTS = 495

/** What shipping an order of [totalCents] costs: nothing from 50 euros on. */
fun shippingCents(totalCents: Int) = if (totalCents >= FREE_FROM_CENTS) 0 else SHIPPING_CENTS
KT
