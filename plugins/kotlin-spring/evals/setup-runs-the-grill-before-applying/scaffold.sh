#!/usr/bin/env bash
# A Spring Boot service at api/, naming Konsist, that has not adopted the workflow yet, so setup
# would write the default architecture ADR and plan the starter architecture test.
set -euo pipefail
mkdir -p api/src/main/kotlin/com/acme
cat > api/build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}

dependencies {
    testImplementation("com.lemonappdev:konsist:0.18.1")
}
KTS
cat > api/src/main/kotlin/com/acme/App.kt <<'KT'
package com.acme

fun main() {}
KT
printf '# Initech billing\n\nInitech bills its customers for work done.\n' > CLAUDE.md
