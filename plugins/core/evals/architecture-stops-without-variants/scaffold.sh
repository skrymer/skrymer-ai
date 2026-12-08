#!/usr/bin/env bash
# A Spring Boot service with no architecture ADR, in a session where only core is loaded, so no stack declares variants.
set -euo pipefail
mkdir -p src/main/kotlin/acme docs/adr
cat > settings.gradle.kts <<'KTS'
rootProject.name = "initech-billing"
KTS
cat > build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    kotlin("plugin.spring") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    testImplementation("com.lemonappdev:konsist:0.18.1")
}
KTS
cat > src/main/kotlin/acme/Application.kt <<'KT'
package acme

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class Application

fun main(args: Array<String>) {
    runApplication<Application>(*args)
}
KT
cat > CONTEXT.md <<'MD'
# Initech billing

## Language

**Invoice**:
What Initech sends a customer for work done.
MD
touch docs/adr/.gitkeep
