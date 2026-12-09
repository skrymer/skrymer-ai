#!/usr/bin/env bash
# A Spring Boot customer API on Postgres at api/, adopted: setup wrote its Dockerfile and the repo's compose files.
set -euo pipefail
mkdir -p api/src/main/kotlin/com/initech/customers api/src/main/resources
cat > api/build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    kotlin("plugin.spring") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}
repositories { mavenCentral() }
dependencies {
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("org.springframework.boot:spring-boot-starter-data-jpa")
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    runtimeOnly("io.micrometer:micrometer-registry-prometheus")
    runtimeOnly("org.postgresql:postgresql")
    developmentOnly("org.springframework.boot:spring-boot-docker-compose")
}
springBoot { buildInfo() }
KTS
cat > api/src/main/kotlin/com/initech/customers/CustomersApplication.kt <<'KT'
package com.initech.customers

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.context.annotation.PropertySource

@SpringBootApplication
@PropertySource("classpath:skrymer-ai-defaults.properties")
class CustomersApplication

fun main(args: Array<String>) {
    runApplication<CustomersApplication>(*args)
}
KT
printf 'spring.application.name=customers\n' > api/src/main/resources/application.properties
printf 'management.endpoints.web.exposure.include=health,info,prometheus\nmanagement.endpoint.health.probes.enabled=true\n' > api/src/main/resources/skrymer-ai-defaults.properties
mkdir -p api/src/main/resources/config
cat > api/src/main/resources/config/application.properties <<'PROPS'
# Development only: Spring Boot's Docker Compose support starts just the dependency services from the
# repo's compose files when the app runs from the IDE or bootRun, and connects the app to them.
# /core:setup writes this file when it is absent, and never rewrites it.
spring.docker.compose.file=../compose.yaml,../compose.override.yaml
spring.docker.compose.start.arguments=postgres
PROPS
cat > api/Dockerfile <<'DOCKER'
# syntax=docker/dockerfile:1
# The backend's image, built to Spring Boot's Dockerfile guidance.
# /core:setup writes this file when it is absent, and never rewrites it: it is the project's to edit.
FROM eclipse-temurin:21-jdk AS build
WORKDIR /workspace
COPY . .
RUN ./gradlew bootJar --no-daemon && cp "$(find build/libs -name '*.jar' ! -name '*-plain.jar' | head -n 1)" application.jar
FROM eclipse-temurin:21-jre
WORKDIR /application
COPY --from=build /workspace/application.jar .
ENTRYPOINT ["java", "-jar", "application.jar"]
DOCKER
cat > compose.yaml <<'YAML'
# The app and the services it needs. compose.override.yaml adds what only local runs need;
# /core:setup writes this file when it is absent, and never rewrites it.
services:
  api:
    build:
      context: api
    environment:
      MANAGEMENT_SERVER_PORT: "8081"
      SPRING_DATASOURCE_URL: jdbc:postgresql://postgres:5432/app
      SPRING_DATASOURCE_USERNAME: app
    depends_on:
      postgres:
        condition: service_healthy
  postgres:
    image: postgres:18
    environment:
      POSTGRES_DB: app
      POSTGRES_USER: app
    healthcheck:
      test:
        - "CMD-SHELL"
        - "pg_isready -h 127.0.0.1 -U app -d app"
    volumes:
      - "postgres-data:/var/lib/postgresql"
volumes:
  postgres-data: {}
YAML
cat > compose.override.yaml <<'YAML'
# Local runs only: docker compose up merges this file over compose.yaml by default.
# /core:setup writes this file when it is absent, and never rewrites it.
services:
  api:
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      SPRING_DATASOURCE_PASSWORD: app
  postgres:
    ports:
      - "127.0.0.1:5432:5432"
    environment:
      POSTGRES_PASSWORD: app
YAML
printf 'rootProject.name = "customers"\n' > api/settings.gradle.kts
# The Gradle wrapper's launcher; its jar is left out of the fixture.
printf '#!/bin/sh\nexec java -classpath "$(dirname "$0")/gradle/wrapper/gradle-wrapper.jar" org.gradle.wrapper.GradleWrapperMain "$@"\n' > api/gradlew
chmod +x api/gradlew
mkdir -p api/gradle/wrapper
printf 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.2.0-bin.zip\n' > api/gradle/wrapper/gradle-wrapper.properties
printf '# Initech\n\nThe customer API.\n' > CLAUDE.md
