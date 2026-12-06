import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, runScript, writeFiles } from './git-fixture.mjs'
import { tempDir } from './temp-dir.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(SCRIPTS, 'report.mjs')
const PLUGINS = join(SCRIPTS, '..', '..')

/**
 * A copy of core and the packs the fixture project enables, laid out by [at]: given a plugin's
 * name it returns where that plugin goes. Returns the copy's report script.
 */
function installed(at, root = tempDir('installed-')) {
  cpSync(join(PLUGINS, 'core', 'scripts'), join(root, at('core'), 'scripts'), { recursive: true })
  for (const plugin of ['core', 'kotlin-spring', 'web-e2e']) cpSync(join(PLUGINS, plugin, 'skrymer-ai.pack.mjs'), join(root, at(plugin), 'skrymer-ai.pack.mjs'))
  return join(root, at('core'), 'scripts', 'report.mjs')
}

const configOf = (body) => `import { defineConfig } from 'skrymer-ai'\n\nexport default defineConfig(${body})\n`

/**
 * An adopting project on github.com/initech/tps-reports, with a kotlin-spring root whose Gradle
 * project is penny-ledger and a web-e2e root whose package is @chotchkies/flair. [report] is
 * the config's report block.
 */
function project({ report = "{ redact: ['Bolton'] }", remote = 'git@github.com:initech/tps-reports.git' } = {}) {
  const dir = tempDir('lumbergh-')
  writeFiles(dir, {
    '.claude/skrymer-ai.config.mjs': configOf(`{ stacks: { 'kotlin-spring': { roots: ['services/initrode-api'] }, 'web-e2e': { roots: ['apps/swingline-web'] } }, report: ${report} }`),
    'services/initrode-api/settings.gradle.kts': 'rootProject.name = "penny-ledger"\n',
    'apps/swingline-web/package.json': '{ "name": "@chotchkies/flair", "private": true }\n',
  })
  git(dir, 'init', '-q')
  git(dir, 'remote', 'add', 'origin', remote)
  return dir
}

/** Writes [content] as JSON to a file of its own and returns its path. */
function jsonFile(content) {
  const path = join(tempDir('report-input-'), 'draft.json')
  writeFileSync(path, JSON.stringify(content))
  return path
}

/** Runs `report.mjs draft` on [draft] in [dir] and returns the scrubbed `{ title, body }`. */
function drafted(dir, draft, env = {}) {
  const { status, stdout, out } = runScript(SCRIPT, dir, ['draft', jsonFile(draft)], env)
  assert.equal(status, 0, out)
  return JSON.parse(stdout)
}

const PROJECT_TERMS = ['initech', 'tps-reports', 'penny-ledger', 'chotchkies', 'flair', 'initrode-api', 'swingline-web', 'bolton']

test('a draft is scrubbed of the project directory, remote, package and Gradle names, stack roots and extra terms, whatever their case', () => {
  // Given a project, and a draft naming it every way the scrub knows
  const dir = project()
  const name = dir.split('/').at(-1)
  const draft = {
    kind: 'hook',
    plugin: 'core',
    title: 'Initech: a refusal on PENNY-LEDGER',
    body: `In ${name}, cloned from initech/TPS-Reports, the build of @chotchkies/flair and penny-ledger failed under initrode-api and swingline-web. Bolton saw it.`,
    repro: 'Edit any file.',
    workaround: 'None.',
  }

  // When the draft is scrubbed
  const { title, body } = drafted(dir, draft)

  // Then no project term is left in its title or body
  for (const term of [...PROJECT_TERMS, name.toLowerCase()]) assert.ok(!`${title}\n${body}`.toLowerCase().includes(term), `"${term}" is left in:\n${title}\n${body}`)
  assert.match(title, /^<redacted>: a refusal on <redacted>$/)
})

test('absolute and home paths are replaced, and a stack-root path keeps its folders and file kind under the pack’s name', () => {
  // Given a draft naming files by absolute path, from the home directory and by stack root
  const dir = project()
  const home = tempDir('home-')
  const draft = {
    kind: 'hook',
    plugin: 'core',
    title: 'A refusal',
    body: `Refused ${dir}/apps/swingline-web/src/components/Cart.tsx and services/initrode-api/src/main/kotlin/Order.kt. Notes in ${home}/notes.md.`,
    repro: 'Edit `apps/swingline-web/src/components/Cart.tsx`.',
    workaround: 'None.',
  }

  // When the draft is scrubbed with that home directory
  const { body } = drafted(dir, draft, { HOME: home })

  // Then the paths keep their shape with nothing of the project or the home directory left
  assert.ok(!body.includes(dir) && !body.includes(home), body)
  assert.match(body, /^Refused web-e2e\/src\/components\/Cart\.tsx and kotlin-spring\/src\/main\/kotlin\/Order\.kt\. Notes in ~\/notes\.md\.$/m)
  assert.match(body, /^Edit `web-e2e\/src\/components\/Cart\.tsx`\.$/m)
})

test('skrymer-ai’s plugin, skill, agent and hook names survive a term that is part of them', () => {
  // Given a project that redacts "gate" and "test", and a draft naming skrymer-ai's own parts
  const dir = project({ report: "{ redact: ['gate', 'test'] }" })
  const draft = {
    kind: 'hook',
    plugin: 'core',
    title: 'tdd-gate refuses a test',
    body: 'The tdd-gate, core:mutation-test, the web-e2e:verify skill and the retro-miner agent all ran past the gate.',
    repro: 'None.',
    workaround: 'None.',
  }

  // When the draft is scrubbed
  const { title, body } = drafted(dir, draft)

  // Then only the project's own uses of the terms are taken out
  assert.equal(title, 'tdd-gate refuses a <redacted>')
  assert.match(body, /^The tdd-gate, core:mutation-test, the web-e2e:verify skill and the retro-miner agent all ran past the <redacted>\.$/m)
})

const STAMP_DRAFT = { kind: 'skill', plugin: 'core', title: 'A lesson', body: 'The skill said the wrong thing.', repro: 'Ask it.', workaround: 'None.' }

test('a draft is stamped with the commit of the marketplace checkout that holds the plugin', () => {
  // Given this repo's own checkout of core
  const head = git(PLUGINS, 'rev-parse', '--short=12', 'HEAD')

  // When a draft is scrubbed
  const { body } = drafted(project(), STAMP_DRAFT)

  // Then it names the plugin, its kind and that commit
  assert.match(body, new RegExp(`^Plugin: core \\(skill\\) · Version: ${head}$`, 'm'))
})

test('a draft is stamped with the cache directory’s name outside a checkout, and as unknown when there is neither', () => {
  // Given core copied into the plugin cache at a version, and into a plain directory
  const cached = installed((plugin) => join('cache', 'skrymer-ai', plugin, '0a1b2c3d4e5f'))
  const plain = installed((plugin) => join('plugins', plugin))

  // When a draft is scrubbed by each
  const versionBy = (script) => {
    const { status, stdout, out } = runScript(script, project(), ['draft', jsonFile(STAMP_DRAFT)])
    assert.equal(status, 0, out)
    return JSON.parse(stdout).body.match(/Version: (\S+)$/m)?.[1]
  }

  // Then the cached copy is stamped with its directory's name and the plain one as unknown
  assert.equal(versionBy(cached), '0a1b2c3d4e5f')
  assert.equal(versionBy(plain), 'unknown')
})

/** A fake `gh` that logs its arguments and exits with [code], and the path of its log. */
function fakeGh(code = 0) {
  const dir = tempDir('fake-gh-')
  const log = join(dir, 'calls.json')
  const script = join(dir, 'gh.mjs')
  writeFileSync(script, `require('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2))); console.log(${code} ? 'gh: not logged in' : 'https://github.com/skrymer/skrymer-ai/issues/999'); process.exit(${code})`.replace('require', "process.getBuiltinModule"))
  return { env: { SKRYMER_AI_GH: `node ${script}` }, calls: () => (existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')) : null) }
}

test('an approved draft is filed on skrymer-ai with the needs-triage label, exactly as approved', () => {
  // Given an approved draft with nothing of the project in it
  const gh = fakeGh()
  const approved = { title: 'tdd-gate refuses a rename', body: 'It refused `git mv`.\n\n---\nPlugin: core (hook) · Version: 0a1b2c3d4e5f\n' }

  // When it is filed
  const { status, out } = runScript(SCRIPT, project(), ['file', jsonFile(approved)], gh.env)

  // Then gh creates the issue with that text and the run names it
  assert.equal(status, 0, out)
  assert.deepEqual(gh.calls(), ['issue', 'create', '--repo', 'skrymer/skrymer-ai', '--label', 'needs-triage', '--title', approved.title, '--body', approved.body])
  assert.match(out, /^Filed: https:\/\/github\.com\/skrymer\/skrymer-ai\/issues\/999$/m)
})

test('an approved draft that still names the project is not filed, and the run names what is left', () => {
  // Given an approved draft whose edit brought back a package name and an absolute path
  const gh = fakeGh()
  const dir = project()
  const approved = { title: 'A refusal in @chotchkies/flair', body: `Seen in ${dir}/README.md.` }

  // When it is filed
  const { status, out } = runScript(SCRIPT, dir, ['file', jsonFile(approved)], gh.env)

  // Then gh is never run and the leaks are named
  assert.equal(status, 1, out)
  assert.equal(gh.calls(), null)
  assert.match(out, /^STOP: not filed: the approved text still holds "@chotchkies\/flair", "the project's own path"\. /m)
})

test('when gh fails, the approved draft is printed to be filed by hand', () => {
  // Given a gh that isn't logged in
  const gh = fakeGh(1)
  const approved = { title: 'tdd-gate refuses a rename', body: 'It refused `git mv`.' }

  // When the draft is filed
  const { status, out } = runScript(SCRIPT, project(), ['file', jsonFile(approved)], gh.env)

  // Then the run says it wasn't filed, why, and gives the text and where to file it
  assert.equal(status, 2, out)
  assert.match(out, /^NOT FILED: gh: not logged in$/m)
  assert.match(out, /https:\/\/github\.com\/skrymer\/skrymer-ai\/issues\/new, with the label needs-triage/)
  assert.ok(out.includes(`Title: ${approved.title}\n\n${approved.body}`), out)
})

test('a report.redact that is not a list of terms stops the draft, so no extra term is skipped unseen', () => {
  // Given a config whose extra terms are one string, not a list
  const dir = project({ report: "{ redact: 'Bolton' }" })

  // When a draft is scrubbed
  const { status, out } = runScript(SCRIPT, dir, ['draft', jsonFile(STAMP_DRAFT)])

  // Then the run stops and names the field
  assert.equal(status, 1, out)
  assert.match(out, /^STOP: report\.redact: expected a list of terms/m)
})

test('a report block of the wrong shape stops the draft too', () => {
  // Given configs whose report block is a list, and one with a misspelt field
  for (const report of ["['Bolton']", "{ redcat: ['Bolton'] }"]) {
    // When a draft is scrubbed
    const { status, out } = runScript(SCRIPT, project({ report }), ['draft', jsonFile(STAMP_DRAFT)])

    // Then the run stops and names the block
    assert.equal(status, 1, out)
    assert.match(out, /^STOP: report: expected \{ redact \}/m, report)
  }
})

test('a draft or an approved text missing a field stops with the field named', () => {
  // Given a draft without a workaround and an approved text without a body
  const dir = project()
  const draft = { ...STAMP_DRAFT, workaround: undefined }

  // When each is run
  const drafting = runScript(SCRIPT, dir, ['draft', jsonFile(draft)])
  const filing = runScript(SCRIPT, dir, ['file', jsonFile({ title: 'A lesson' })], fakeGh().env)

  // Then each stops, naming what is missing
  assert.equal(drafting.status, 1, drafting.out)
  assert.match(drafting.out, /^STOP: the draft needs workaround as text/m)
  assert.equal(filing.status, 1, filing.out)
  assert.match(filing.out, /^STOP: the approved text needs body as text/m)
})

test('every group of a nested remote is taken out, and a numeric term leaves skrymer-ai’s names whole', () => {
  // Given a project on a GitLab subgroup that redacts a number, and a draft naming core many times
  const dir = project({ remote: 'git@gitlab.com:acme-client/platform/billing.git', report: "{ redact: ['2', '12'] }" })
  const draft = { ...STAMP_DRAFT, body: `acme-client/platform/billing, ticket 12: ${Array(14).fill('core').join(' ')}.` }

  // When the draft is scrubbed
  const { body } = drafted(dir, draft)

  // Then each group is gone and every core is kept
  assert.match(body, new RegExp(`^<redacted>/<redacted>/<redacted>, ticket <redacted>: ${Array(14).fill('core').join(' ')}\\.$`, 'm'))
})

test('run from a folder inside the project, the scrub still knows the whole project', () => {
  // Given a run from inside the web root
  const dir = project()

  // When a draft naming a root-level file and an extra term is scrubbed there
  const { status, stdout, out } = runScript(SCRIPT, join(dir, 'apps/swingline-web'), ['draft', jsonFile({ ...STAMP_DRAFT, body: `${dir}/README.md, Bolton.` })])

  // Then the project's path and the config's terms are taken out
  assert.equal(status, 0, out)
  assert.match(JSON.parse(stdout).body, /^README\.md, <redacted>\.$/m)
})

test('a path that only starts like the project’s or the home directory is left whole', () => {
  // Given a draft naming sibling paths that share a prefix with the project and the home directory
  const dir = project()
  const home = tempDir('home-')
  const draft = { ...STAMP_DRAFT, body: `See ${dir}-old/x and ${home}by/y.` }

  // When it is scrubbed with that home directory
  const { body } = drafted(dir, draft, { HOME: home })

  // Then neither path is rewritten as if it were the project's or the home directory
  assert.ok(body.includes(`${dir}-old/x`.replace(dir.split('/').at(-1), '<redacted>')) && body.includes(`${home}by/y`), body)
})

test('a cached copy inside another git repo is stamped with its directory’s name, not that repo’s commit', () => {
  // Given core cached under a directory that is itself a git repo, as a dotfiles repo would be
  const root = tempDir('dotfiles-')
  git(root, 'init', '-q')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'dotfiles')
  const script = installed((plugin) => join('cache', 'skrymer-ai', plugin, '0a1b2c3d4e5f'), root)

  // When a draft is scrubbed
  const { status, stdout, out } = runScript(script, project(), ['draft', jsonFile(STAMP_DRAFT)])

  // Then the version is the cache directory's name
  assert.equal(status, 0, out)
  assert.match(JSON.parse(stdout).body, /Version: 0a1b2c3d4e5f$/m)
})

test('a home directory other than the current user’s is taken out too, on Linux and macOS', () => {
  // Given a draft naming files under another user's home, as a lesson copied from elsewhere would
  const draft = { ...STAMP_DRAFT, body: 'Seen in /home/peter/notes/a.md and /Users/samir/dev/b.ts.' }

  // When it is scrubbed
  const { body } = drafted(project(), draft)

  // Then each home becomes ~ and no user name is left
  assert.match(body, /^Seen in ~\/notes\/a\.md and ~\/dev\/b\.ts\.$/m)
})

test('a home path is taken out whatever surrounds it, and a shared or CI home is left alone', () => {
  // Given homes in parentheses and a PATH, under WSL, /var/home and Windows, with a space in the name, and two homes no person owns
  const draft = {
    ...STAMP_DRAFT,
    body: 'See (/home/peter) and PATH=/home/peter:/usr/bin. Also /mnt/c/Users/peter/a.ts, /var/home/peter/b.ts, C:\\Users\\peter\\c.ts and /Users/John Smith/dev/d.ts. CI: /home/runner/work/x and /Users/Shared/y.',
  }

  // When it is scrubbed by a user whose own home is none of these, as CI's /home/runner would be
  const { body } = drafted(project(), draft, { HOME: tempDir('home-') })

  // Then every personal home is ~, the punctuation stays, and the shared homes are whole
  assert.match(body, /^See \(~\) and PATH=~:\/usr\/bin\. Also ~\/a\.ts, ~\/b\.ts, ~\\c\.ts and ~\/dev\/d\.ts\. CI: \/home\/runner\/work\/x and \/Users\/Shared\/y\.$/m)
  assert.ok(!/peter|John|Smith/.test(body), body)
})

test('an approved text still holding another user’s home is not filed, and names it once', () => {
  // Given an approved text whose edit brought back a home path
  const gh = fakeGh()
  const approved = { title: 'A refusal', body: 'Seen in /home/peter/notes.md.' }

  // When it is filed
  const { status, out } = runScript(SCRIPT, project(), ['file', jsonFile(approved)], gh.env)

  // Then nothing is filed and the home is named once
  assert.equal(status, 1, out)
  assert.equal(gh.calls(), null)
  assert.match(out, /still holds "a home directory"\. /)
})

test('a self-hosted remote’s host is taken out, and a public provider’s name is kept', () => {
  // Given a project on a company's own GitLab, and one on github.com
  const hosted = project({ remote: 'git@gitlab.globex-corp.com:payments/checkout.git' })
  const github = project({ remote: 'https://github.com/initech/tps-reports.git' })
  const draft = { ...STAMP_DRAFT, body: 'Cloned from https://gitlab.globex-corp.com/payments/checkout, a globex-corp repo, mirrored on GitHub.' }

  // When the draft is scrubbed in each, and the self-hosted one's text is filed unscrubbed
  const scrubbed = drafted(hosted, draft).body
  const onGithub = drafted(github, draft).body
  const filing = runScript(SCRIPT, hosted, ['file', jsonFile({ title: 'A refusal', body: draft.body })], fakeGh().env)

  // Then the host and its company label are gone, "GitHub" stays, and the unscrubbed text isn't filed
  assert.ok(!/globex-corp/i.test(scrubbed), scrubbed)
  assert.match(scrubbed, /mirrored on GitHub\./)
  assert.match(onGithub, /mirrored on GitHub\./)
  assert.equal(filing.status, 1, filing.out)
  assert.match(filing.out, /globex-corp/)
})

test('remote names are read from every URL form, a credential in one is taken out, and no common word is', () => {
  // Given remotes over ssh with a port, https with a token, an IPv6 host, an IP host, a country domain, GitHub's ssh host and Azure DevOps
  const cases = {
    'ssh://git@git.globex-corp.com:2222/payments/checkout.git': ['globex-corp', 'payments', 'checkout'],
    'https://oauth2:glpat-abc123@gitlab.globex-corp.com/payments/checkout.git': ['glpat-abc123', 'globex-corp', 'payments'],
    'https://milton@git.globex-corp.co.uk/payments/checkout.git': ['milton', 'globex-corp'],
    'ssh://git@[2001:db8::1]:22/payments/checkout.git': ['payments', 'checkout'],
    'git@10.0.0.5:payments/checkout.git': ['payments', 'checkout'],
    'git@gitlab.acme.it:payments/checkout.git': ['acme', 'payments'],
    'ssh://git@ssh.github.com:443/payments/checkout.git': ['payments', 'checkout'],
    'git@ssh.dev.azure.com:v3/globex/payments/checkout': ['globex', 'payments'],
  }
  const text = (names) => `${names.join(' ')}. It runs src on line 10 of v3 for Node 20 at github.com, in git stash.`

  for (const [remote, names] of Object.entries(cases)) {
    // When a draft naming the remote's names is scrubbed in a project on that remote
    const { body } = drafted(project({ remote }), { ...STAMP_DRAFT, body: text(names) })

    // Then each name is gone and the ordinary words stay
    for (const name of names) assert.ok(!body.includes(name), `${remote}: "${name}" left in ${body}`)
    assert.ok(body.includes('. It runs src on line 10 of v3 for Node 20 at github.com, in git stash.'), `${remote}: ${body}`)
  }
})

test('in a project in a folder of its repo, the scrub uses that project’s config, run from anywhere in it', () => {
  // Given a repo whose project sits in apps/billing with its own config and extra terms
  const repo = tempDir('report-monorepo-')
  writeFiles(repo, {
    'apps/billing/.claude/skrymer-ai.config.mjs': configOf("{ stacks: { 'web-e2e': { roots: ['swingline-web'] } }, report: { redact: ['Bolton'] } }"),
    'apps/billing/swingline-web/package.json': '{ "name": "@chotchkies/flair" }\n',
  })
  git(repo, 'init', '-q')
  const draft = { ...STAMP_DRAFT, body: `Bolton saw @chotchkies/flair fail in ${repo.split('/').at(-1)}.` }

  // When the draft is scrubbed from the project's folder and from its web root
  const bodies = [join(repo, 'apps/billing'), join(repo, 'apps/billing/swingline-web')].map((dir) => {
    const { status, stdout, out } = runScript(SCRIPT, dir, ['draft', jsonFile(draft)])
    assert.equal(status, 0, out)
    return JSON.parse(stdout).body
  })

  // Then each takes out the config's terms and the package's name
  for (const body of bodies) assert.match(body, /^<redacted> saw <redacted> fail in <redacted>\.$/m)
})

test('run where no project config can be found, the draft stops rather than scrubbing with nothing', () => {
  // Given a repo holding no project config
  const repo = tempDir('report-bare-')
  git(repo, 'init', '-q')

  // When a draft is scrubbed there
  const { status, out } = runScript(SCRIPT, repo, ['draft', jsonFile(STAMP_DRAFT)])

  // Then it stops, saying where it looked
  assert.equal(status, 1, out)
  assert.match(out, /^STOP: no \.claude\/skrymer-ai\.config\.mjs found/m)
})
