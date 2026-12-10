#!/usr/bin/env bash
# A Vite + React frontend at web/ beside a Spring Boot API at api/, adopted: setup wrote the frontend's
# Dockerfile and nginx.conf, the backend's Dockerfile, and the repo's compose files.
set -euo pipefail
mkdir -p web/src api/src/main/kotlin/com/initech/contacts
cat > web/package.json <<'JSON'
{
  "name": "initech-contacts",
  "private": true,
  "type": "module",
  "devEngines": { "packageManager": { "name": "pnpm", "version": "^12", "onFail": "download" } },
  "scripts": { "dev": "vite", "build": "tsc -b && vite build" },
  "dependencies": { "react": "^19.2.0", "react-dom": "^19.2.0" },
  "devDependencies": { "vite": "^7.0.0", "typescript": "^5.9.0" }
}
JSON
cat > web/src/api.ts <<'TS'
/** The contacts the API returns, fetched through the frontend's own origin. */
export async function contacts(): Promise<{ id: number; name: string }[]> {
  const response = await fetch('/api/contacts')
  if (!response.ok) throw new Error(`contacts: ${response.status}`)
  return response.json()
}
TS
cat > web/nginx.conf <<'NGINX'
# The frontend's server. /core:setup writes this file when it is absent, and never rewrites it.
server {
    listen 8080;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;
    # Docker's embedded DNS, which compose's network names resolve through.
    resolver 127.0.0.11 valid=10s;

    # API calls go to the backend service, so the browser talks to one origin and needs no CORS setup.
    location /api/ {
        set $api http://api:8080;
        proxy_pass $api;
    }

    # A client-side route has no file of its own, so it gets the app's index.
    location / {
        try_files $uri $uri/ /index.html;
    }
}
NGINX
cat > web/Dockerfile <<'DOCKER'
# syntax=docker/dockerfile:1
# /core:setup writes this file when it is absent, and never rewrites it: it is the project's to edit.
FROM node:26-alpine AS build
WORKDIR /app
COPY --from=ghcr.io/pnpm/pnpm:12-alpine /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done
COPY package.json ./
RUN pnpm install
COPY . .
RUN pnpm run build
FROM nginxinc/nginx-unprivileged:1.30-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER nginx
DOCKER
cat > api/build.gradle.kts <<'KTS'
plugins {
    kotlin("jvm") version "2.2.0"
    id("org.springframework.boot") version "4.0.0"
}
repositories { mavenCentral() }
dependencies {
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    runtimeOnly("org.postgresql:postgresql")
}
KTS
cat > api/src/main/kotlin/com/initech/contacts/ContactsApplication.kt <<'KT'
package com.initech.contacts

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController

@SpringBootApplication
class ContactsApplication

@RestController
class Contacts {
    @GetMapping("/api/contacts")
    fun contacts() = listOf(mapOf("id" to 1, "name" to "Peter Gibbons"))
}

fun main(args: Array<String>) {
    runApplication<ContactsApplication>(*args)
}
KT
cat > api/Dockerfile <<'DOCKER'
# syntax=docker/dockerfile:1
# The backend's image. /core:setup writes this file when it is absent, and never rewrites it.
FROM eclipse-temurin:21-jdk AS build
WORKDIR /workspace
COPY . .
RUN ./gradlew bootJar --no-daemon && cp "$(find build/libs -name '*.jar' ! -name '*-plain.jar' | head -n 1)" application.jar
FROM eclipse-temurin:21-jre
WORKDIR /application
COPY --from=build /workspace/application.jar .
USER 1000
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "application.jar"]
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
    healthcheck:
      test:
        - "CMD-SHELL"
        - "bash -c 'exec 3<>/dev/tcp/127.0.0.1/8081 && printf \"GET /actuator/health/readiness HTTP/1.0\\r\\n\\r\\n\" >&3 && grep -q UP <&3'"
  web:
    build:
      context: web
    depends_on:
      api:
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
  web:
    ports:
      - "127.0.0.1:8081:8080"
  postgres:
    environment:
      POSTGRES_PASSWORD: app
YAML
printf 'rootProject.name = "contacts"\n' > api/settings.gradle.kts
printf '#!/bin/sh\nexec java -classpath "$(dirname "$0")/gradle/wrapper/gradle-wrapper.jar" org.gradle.wrapper.GradleWrapperMain "$@"\n' > api/gradlew
chmod +x api/gradlew
printf '# Initech\n\nThe contacts app.\n' > CLAUDE.md
