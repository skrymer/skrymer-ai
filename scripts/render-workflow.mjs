#!/usr/bin/env node
/**
 * Renders the workflow and the container files `/core:setup` generates for a fixture project with
 * every pack's stack (a Spring Boot root, a React app with Playwright on pnpm, and a desktop shell) into `<out>`:
 * `.github/workflows/skrymer-ai.yml` and the desktop shell's `.github/workflows/skrymer-ai.release.yml`, so
 * CI can lint them with actionlint and zizmor, and each
 * Dockerfile, `.dockerignore` and compose file, so CI can check the compose files with
 * `docker compose config`, with `prod.env` giving each variable the production overlay requires a
 * placeholder.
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
  // Its backends name every dependency service setup can add, one relational database each, so CI
  // checks them all in the compose files.
  'api/build.gradle.kts':
    'plugins {\n  id("org.springframework.boot") version "4.0.0"\n}\ndependencies {\n  runtimeOnly("org.postgresql:postgresql")\n' +
    '  implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n' +
    '  implementation("org.springframework.kafka:spring-kafka")\n  implementation("org.springframework.boot:spring-boot-starter-data-redis")\n}\n',
  // Two drivers, of which the first, MySQL, is the one database it gets.
  'billing/build.gradle.kts': 'plugins {\n  id("org.springframework.boot") version "4.0.0"\n}\ndependencies {\n  runtimeOnly("com.mysql:mysql-connector-j")\n  runtimeOnly("org.mariadb.jdbc:mariadb-java-client")\n}\n',
  'ledger/build.gradle.kts': 'plugins {\n  id("org.springframework.boot") version "4.0.0"\n}\ndependencies {\n  runtimeOnly("org.mariadb.jdbc:mariadb-java-client")\n}\n',
  'web/package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '^12', onFail: 'ignore' } }, dependencies: { react: '^19.0.0' }, devDependencies: { '@playwright/test': '^1.50.0' } }),
  'web/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'web/.nvmrc': '24\n',
  'web/playwright.config.ts': 'export default {}\n',
  // A desktop shell, nested so its containerless app leaves the others' compose be: its job runs on
  // the runner its pack names, and lifts AppArmor's restriction for Chromium's sandbox.
  'app/desktop/electron.vite.config.ts': 'export default {}\n',
  'app/desktop/package.json': JSON.stringify({ devEngines: { packageManager: { name: 'pnpm', version: '^12', onFail: 'ignore' } }, devDependencies: { electron: '^45.0.0' } }),
  'app/desktop/pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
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
  const release = plan.changes.find(({ path }) => path === join('.github', 'workflows', 'skrymer-ai.release.yml'))
  if (!release) throw new Error('setup planned no release workflow for the fixture')
  const containers = plan.changes.filter(({ path }) => /(?:^|\/)(?:Dockerfile|\.dockerignore|compose[^/]*\.yaml)$/.test(path))
  if (!containers.some(({ path }) => path === 'compose.yaml')) throw new Error('setup planned no compose file for the fixture')
  const prod = containers.find(({ path }) => path === 'compose.prod.yaml')
  if (!prod) throw new Error('setup planned no production overlay for the fixture')
  const required = [...new Set([...prod.after.matchAll(/\$\{(\w+):\?/g)].map(([, name]) => name))]
  const env = { path: 'prod.env', after: required.map((name) => `${name}=placeholder`).join('\n') + '\n' }
  for (const { path, after } of [workflow, release, ...containers, env]) {
    mkdirSync(dirname(join(out, path)), { recursive: true })
    writeFileSync(join(out, path), after)
    process.stdout.write(`${join(out, path)}\n`)
  }
} finally {
  rmSync(project, { recursive: true, force: true })
}
