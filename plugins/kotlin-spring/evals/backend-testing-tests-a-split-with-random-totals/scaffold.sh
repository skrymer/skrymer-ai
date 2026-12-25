#!/usr/bin/env bash
# A shop's pure rule that shares a discount over an order's lines, with no test yet. Gradle is declared, not run.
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
cat > $P/Discount.kt <<'KT'
package com.initech.shop.orders.domain

/** One line of an order: [quantity] pieces at [unitCents] each. */
data class Line(val quantity: Int, val unitCents: Int) {
    init {
        require(quantity >= 0 && unitCents >= 0) { "A line has no negative quantity or price" }
    }

    val cents get() = quantity * unitCents
}

/** The [discountCents] shared over [lines] by what each costs, in the lines' order. The cents rounding leaves go to the largest remainders. */
fun shareDiscount(discountCents: Int, lines: List<Line>): List<Int> {
    val total = lines.sumOf(Line::cents)
    require(discountCents in 0..total) { "A discount is at most what the order costs" }
    if (total == 0) return lines.map { 0 }
    val exact = lines.map { discountCents.toLong() * it.cents }
    val shares = exact.map { (it / total).toInt() }.toMutableList()
    exact.indices.sortedByDescending { exact[it] % total }.take(discountCents - shares.sum()).forEach { shares[it]++ }
    return shares
}
KT
