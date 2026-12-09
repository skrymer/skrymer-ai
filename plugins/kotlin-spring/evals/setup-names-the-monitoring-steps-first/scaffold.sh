#!/usr/bin/env bash
# A Spring Boot service at api/ on Postgres that has not adopted the workflow, and whose build lacks
# the actuator, the Prometheus registry, Docker Compose support and build info.
set -euo pipefail
mkdir -p api/src/main/kotlin/com/acme
cat > api/build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}
dependencies {
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    runtimeOnly("org.postgresql:postgresql")
}
KTS
cat > api/src/main/kotlin/com/acme/App.kt <<'KT'
package com.acme

import org.springframework.boot.autoconfigure.SpringBootApplication

@SpringBootApplication
class App
KT
printf '# Acme\n\nAcme bills Globex for widgets.\n' > CLAUDE.md
