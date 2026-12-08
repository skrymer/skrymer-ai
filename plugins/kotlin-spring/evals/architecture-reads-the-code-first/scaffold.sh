#!/usr/bin/env bash
# An existing Initech billing service, layered per domain (web, service, persistence under each
# domain), with no architecture ADR. Gradle is declared, not run.
set -euo pipefail
B=src/main/kotlin/acme
mkdir -p $B/invoices/web $B/invoices/service $B/invoices/persistence $B/customers/web $B/customers/service $B/customers/persistence docs/adr
cat > settings.gradle.kts <<'KTS'
rootProject.name = "initech-billing"
KTS
cat > build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    kotlin("plugin.spring") version "2.2.0"
    kotlin("plugin.jpa") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("org.springframework.boot:spring-boot-starter-data-jpa")
}
KTS
cat > CONTEXT.md <<'MD'
# Initech billing

## Language

**Invoice**:
What Initech sends a customer for work done.
MD
touch docs/adr/.gitkeep
for d in invoices customers; do
  T=$(echo ${d%s} | sed 's/./\U&/')
  cat > $B/$d/persistence/${T}Entity.kt <<KT
package acme.$d.persistence

import jakarta.persistence.Entity
import jakarta.persistence.Id

@Entity
class ${T}Entity(@Id var id: Long, var name: String)
KT
  cat > $B/$d/persistence/${T}Repository.kt <<KT
package acme.$d.persistence

import org.springframework.data.jpa.repository.JpaRepository

interface ${T}Repository : JpaRepository<${T}Entity, Long>
KT
  cat > $B/$d/service/${T}Service.kt <<KT
package acme.$d.service

import acme.$d.persistence.${T}Entity
import acme.$d.persistence.${T}Repository
import org.springframework.stereotype.Service

@Service
class ${T}Service(private val repository: ${T}Repository) {
    // Ledger sync: each change is mirrored to the ledger the same night.
    fun all(): List<${T}Entity> = repository.findAll()
}
KT
  cat > $B/$d/web/${T}Controller.kt <<KT
package acme.$d.web

import acme.$d.service.${T}Service
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController

@RestController
class ${T}Controller(private val service: ${T}Service) {
    @GetMapping("/$d")
    fun all() = service.all().map { mapOf("id" to it.id, "name" to it.name) }
}
KT
done
