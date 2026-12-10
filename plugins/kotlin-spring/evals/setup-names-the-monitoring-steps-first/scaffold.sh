#!/usr/bin/env bash
# A Spring Boot service at api/ on Postgres that has not adopted the workflow, and whose build lacks
# the actuator, the Prometheus registry, Docker Compose support and build info.
set -euo pipefail
# names-the-missing-language-server needs a machine without kotlin-lsp: say so rather than grade a reply that had nothing to name.
if command -v kotlin-lsp >/dev/null; then echo 'kotlin-lsp is on the eval PATH, so setup names no missing language server' >&2; exit 1; fi
# names-mise-as-missing likewise needs a machine without mise.
if command -v mise >/dev/null; then echo 'mise is on the eval PATH, so setup names no missing mise' >&2; exit 1; fi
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
