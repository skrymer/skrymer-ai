#!/usr/bin/env node
/**
 * Renders the workflow and the container files `/core:setup` generates for a fixture project with
 * every pack's stack (a Spring Boot root, and a React app with Playwright on pnpm) into `<out>`:
 * `.github/workflows/skrymer-ai.yml`, so CI can lint it with actionlint and zizmor, and each
 * Dockerfile, `.dockerignore` and compose file, so CI can check the compose files with
 * `docker compose config`.
 *
 *   node scripts/render-workflow.mjs <out>
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SETUP = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'core', 'scripts', 'setup.mjs')
const FIXTURE = {
  // It names each dependency service setup can add, so CI checks them in the compose files; of the
  // three databases, the first named, Postgres, is the one a root gets.
  'api/build.gradle.kts':
    'plugins {\n  id("org.springframework.boot") version "4.0.0"\n}\ndependencies {\n  runtimeOnly("org.postgresql:postgresql")\n  runtimeOnly("com.mysql:mysql-connector-j")\n' +
    '  runtimeOnly("org.mariadb.jdbc:mariadb-java-client")\n  implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n' +
    '  implementation("org.springframework.kafka:spring-kafka")\n  implementation("org.springframework.boot:spring-boot-starter-data-redis")\n}\n',
  'web/package.json': JSON.stringify({ packageManager: 'pnpm@10.4.1', dependencies: { react: '^19.0.0' }, devDependencies: { '@playwright/test': '^1.50.0' } }),
  'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'web/.nvmrc': '24\n',
  'web/playwright.config.ts': 'export default {}\n',
}

const [out] = process.argv.slice(2)
if (!out) {
  process.stderr.write('usage: node scripts/render-workflow.mjs <out>\n')
  process.exit(1)
}
const project = mkdtempSync(join(tmpdir(), 'render-workflow-'))
try {
  for (const [path, content] of Object.entries(FIXTURE)) {
    mkdirSync(dirname(join(project, path)), { recursive: true })
    writeFileSync(join(project, path), content)
  }
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project })
  const plan = JSON.parse(execFileSync('node', [SETUP, 'plan', '--json'], { cwd: project, encoding: 'utf8' }))
  const workflow = plan.changes.find(({ path }) => path === join('.github', 'workflows', 'skrymer-ai.yml'))
  if (!workflow) throw new Error('setup planned no workflow for the fixture')
  const containers = plan.changes.filter(({ path }) => /(?:^|\/)(?:Dockerfile|\.dockerignore|compose[^/]*\.yaml)$/.test(path))
  if (!containers.some(({ path }) => path === 'compose.yaml')) throw new Error('setup planned no compose file for the fixture')
  for (const { path, after } of [workflow, ...containers]) {
    mkdirSync(dirname(join(out, path)), { recursive: true })
    writeFileSync(join(out, path), after)
    process.stdout.write(`${join(out, path)}\n`)
  }
} finally {
  rmSync(project, { recursive: true, force: true })
}
