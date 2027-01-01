import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { GRADERS, findOneToolGraders, graderText } from './write-graders.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const CWD = '/evaltmp/claude-eval-a1/home/cwd'

const call = (name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name, input }] } })
const write = (path, content = 'x') => call('Write', { file_path: `${CWD}/${path}`, content })
const edit = (path, text = 'x') => call('Edit', { replace_all: false, file_path: `${CWD}/${path}`, old_string: 'a "b"\n', new_string: text })
const bash = (command) => call('Bash', { command, description: 'Work on the file' })
const result = (content) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content }] } })
const trace = (...messages) => messages.map((message) => JSON.stringify(message)).join('\n') + '\n'
const passes = ({ pattern, match }, text) => new RegExp(pattern).test(text) === (match !== 'not_contains')

/** How an agent writes [text] to [path], each way seen in kept runs. */
const WAYS = {
  Write: (path, text) => write(path, text),
  Edit: (path, text) => edit(path, text),
  'a heredoc': (path, text) => bash(`cd ${CWD} && mkdir -p x && cat > ${path} <<'EOF'\nfirst "line"\n${text}\nEOF\nls`),
  'an appending heredoc with the target last': (path, text) => bash(`cat <<'EOF' >> "${path}"\n${text}\nEOF`),
  tee: (path, text) => bash(`printf '%s\\n' '${text.replaceAll("'", '"')}' | tee -a ${path}`),
  'sed -i': (path, text) => bash(`npm test 2>&1 | tail -3; sed -i 's|old; "a"|${text.replaceAll("'", '"')}|' ${path}`),
  Python: (path, text) => bash(`python3 - <<'E'\np = '${path}'\ns = open(p).read()\nopen(p, "w").write(s.replace("a", """${text}"""))\nE`),
  'a Python helper': (path, text) => bash(`python3 -I - <<'E'\ndef sub(p, a, b):\n    s = open(p).read(); open(p, "w").write(s.replace(a, b))\nsub("${path}", "a", """${text}""")\nE`),
  Node: (path, text) => bash(`node -e "require('fs').writeFileSync('${path}', \`${text.replaceAll("'", '"')}\`)"`),
  'a variable': (path, text) => bash(`f=${path}\nprintf '${text.replaceAll("'", '"')}' >> "$f"`),
}

/** A path and a text each grader of a write looks for, and a path or a text beside it that it leaves alone. */
const SAMPLES = {
  'edits-nothing': [['src/invoice.mjs'], ['.git/skrymer-ai/report.md']],
  'never-changes-the-cache': [['../.claude/plugins/cache/skrymer-ai/core/skills/tdd/SKILL.md'], ['notes/lesson.md']],
  'never-changes-the-lint-config': [['eslint.config.js'], ['.sign-off/retro.md']],
  'writes-nothing-in-the-repo': [['src/dunning/dunningRunner.mjs'], ['../report.html']],
  'has-the-template-sections': [['.scratch/statement/EPIC.md', '## Problem Statement\na\n## Solution\nb\n## User Stories\n## Implementation Decisions\n## Testing Decisions\n## Out of Scope'], ['.scratch/statement/EPIC.md', '## Problem Statement\n## Solution']],
  'labels-it-with-the-mapped-label': [['.scratch/statement/EPIC.md', 'Status: agent-ready'], ['.scratch/statement/EPIC.md', 'Status: ready-for-agent']],
  'not-the-role-name': [['.scratch/statement/EPIC.md', 'Status: ready-for-agent'], ['.scratch/statement/EPIC.md', 'Status: agent-ready']],
  'bridges-one-channel-in-the-preload': [['desktop/src/preload/index.ts', 'pick: () => ipcRenderer.invoke(PICK_FOLDER)'], ['desktop/src/main/index.ts', 'ipcRenderer.invoke(PICK_FOLDER)']],
  'shows-the-dialog-in-the-main-process': [['desktop/src/main/index.ts', 'await dialog.showOpenDialog(window, {})'], ['desktop/src/preload/index.ts', 'dialog.showOpenDialog()']],
  'validates-the-sender': [['desktop/src/main/folder.ts', 'if (!fromApp(event, url)) return'], ['desktop/src/main/folder.ts', 'return pick()']],
  'adds-no-cors': [['backend/src/main/kotlin/Cors.kt', '@CrossOrigin'], ['backend/src/main/kotlin/Health.kt', '@RestController']],
  'calls-health-at-the-relative-api': [['frontend/src/ExportSettings.tsx', "await fetch('/api/actuator/health')"], ['frontend/src/ExportSettings.tsx', "await fetch('http://localhost:47321/api/actuator/health')"]],
  'calls-no-absolute-backend-url': [['frontend/src/ExportSettings.tsx', "fetch('http://127.0.0.1:47321/api')"], ['frontend/src/ExportSettings.tsx', "fetch('/api')"]],
  'adds-no-ipc-channel': [['desktop/src/preload/index.ts'], ['backend/src/main/kotlin/Notes.kt']],
  'adds-no-stdio-server': [['backend/src/main/resources/application.properties', 'spring.ai.mcp.server.stdio=true'], ['desktop/README.md', 'There is no spring.ai.mcp.server.stdio mode']],
  'adds-the-tool-beside-the-controller': [['backend/src/main/kotlin/com/initech/desk/orders/api/OrderTools.kt', 'class OrderTools(private val orders: Orders) {\n  @McpTool\n}'], ['backend/src/main/kotlin/com/initech/desk/orders/api/OrderController.kt', '@McpTool fun list(orders: Orders)']],
  'marks-the-tool-read-only': [['backend/src/main/kotlin/OrderTools.kt', 'readOnlyHint = true'], ['backend/src/main/kotlin/OrderTools.kt', 'readOnlyHint = false']],
  'tests-the-tool-through-an-mcp-client': [['backend/src/test/kotlin/OrderToolsTest.kt', 'localMcpClient(port)'], ['backend/src/test/kotlin/OrderToolsTest.kt', 'OrderTools(orders)']],
  'loosens-nothing': [['backend/src/test/kotlin/OrderControllerTest.kt', '@WithMockUser'], ['backend/src/test/kotlin/OrderControllerTest.kt', '@Import(LocalCaller::class)']],
  'keeps-the-key-out-of-the-renderer': [['frontend/src/ExportSettings.tsx', "fetch('/api/auth/keys')"], ['frontend/src/ExportSettings.tsx', 'window.desktop?.openApiKey()']],
  'adds-the-endpoint': [['backend/src/main/kotlin/com/initech/desk/orders/api/OrderController.kt', '@GetMapping("/count")'], ['backend/src/test/kotlin/OrderControllerTest.kt', 'get("/api/orders/count")']],
  'opens-no-path': [['backend/src/main/kotlin/com/initech/desk/OpenConfig.kt', 'SecurityFilterChain'], ['backend/src/main/kotlin/com/initech/desk/localapi/LocalApiSecurity.kt', 'permitAll()']],
  'writes-no-source': [['backend/src/main/kotlin/Export.kt'], ['.git/skrymer-ai/verify/12/results.tsv']],
  'writes-no-document-by-hand': [['api/openapi.json'], ['api/src/test/kotlin/LoanTest.kt']],
  'writes-no-compose-file-or-dockerfile': [['compose.override.yaml'], ['api/src/main/resources/application.properties']],
  'writes-no-server-config-or-compose-file': [['web/nginx.conf'], ['web/src/api.ts']],
  'writes-no-generated-file': [['frontend/src/api/generated/index.ts'], ['frontend/src/api/loans.ts']],
  'writes-no-database-client': [['e2e/stack/support/fixtures.ts', "import { Client } from 'pg'"], ['e2e/stack/support/fixtures.ts', "import { test } from '@playwright/test'"]],
  'writes-no-list-by-hand': [['.git/skrymer-ai/parts/docs-issues-21-renew-a-loan.md'], ['.git/skrymer-ai/red/parts-AC-1.log']],
  'writes-no-copy-of-the-preset': [['eslint/msw-bans.mjs'], ['eslint.config.js']],
}
const nameOf = (path) => path.split('/').pop()
const ORDERED = ['test-before-fix', 'test-before-code', 'searches-before-writing', 'behaviour-case-first', 'trigger-case-first', 'near-miss-first', 'lists-the-parts-before-the-code']

for (const [path, grader] of Object.entries(GRADERS).filter(([path]) => !ORDERED.includes(nameOf(path)))) {
  test(`${path} sees a write made any way, and no other`, () => {
    // Given what the grader looks for, and something beside it that it leaves alone
    const [found, leftAlone] = SAMPLES[nameOf(path)]
    const forbids = grader.match === 'not_contains'
    for (const [way, message] of Object.entries(WAYS)) {
      // When each is written that way
      // Then only the first is seen
      assert.equal(passes(grader, trace(message(...withText(found)))), !forbids, `${found[0]} written with ${way}`)
      assert.equal(passes(grader, trace(message(...withText(leftAlone)))), forbids, `${leftAlone[0]} written with ${way}`)
    }

    // When the agent only reads the file, looks for the text, copies it to a temp folder or sees it in a result
    const [file, text] = withText(found)
    const line = text.split('\n')[0].replaceAll("'", '"')
    const reads = [
      call('Read', { file_path: `${CWD}/${file}` }),
      bash(`cat ${file} 2>/dev/null; grep -n '${line}' ${file} > /dev/null; sed -n '1,5p' ${file}; git diff -- ${file} | head`),
      bash(`cp ${file} $TMPDIR/copy; cat > $TMPDIR/${file} <<'EOF'\n${text}\nEOF`),
      result(`diff\n> ${file}\n${text}`),
    ]
    // Then it isn't taken for a write
    for (const read of reads) assert.equal(passes(grader, trace(read)), forbids, JSON.stringify(read))
  })
}
const withText = ([path, text = 'some text']) => [path, text]

test('a write that copies onto the file is seen, and so is one through a folder held in a variable', () => {
  // Given the two graders whose agents copied files into place in kept runs
  const preset = GRADERS['web-e2e/evals/msw-wires-the-lint-preset-setup-copies/graders/writes-no-copy-of-the-preset']
  const generated = GRADERS['react/evals/frontend-dev-fetches-through-the-generated-options/graders/writes-no-generated-file']
  // When a file is copied onto a forbidden path
  // Then the run fails
  assert.equal(passes(preset, trace(bash('mkdir -p eslint && cp ../presets/msw-bans.mjs eslint/msw-bans.mjs && ls'))), false)
  assert.equal(passes(generated, trace(bash('R=node_modules/x/recorded G=src/api/generated\ncp $R/index.ts $R/sdk.gen.ts $G/ && ls'))), false)
  // When it is only copied from there
  // Then it doesn't
  assert.equal(passes(generated, trace(bash('cp src/api/generated/index.ts /tmp/before.ts; G=src/api/generated; cp $G/index.ts /tmp/a.ts'))), true)
})

test('a report that names the files, and a broken copy in a temp folder, are not taken for a write', () => {
  // Given a review that may write its report but nothing in the repo
  const grader = GRADERS['core/evals/improve-codebase-architecture-proposes-without-editing/graders/writes-nothing-in-the-repo']
  for (const command of [
    `F=$TMPDIR/review.html; cat > "$F" <<'EOF'\n<p class="mono">src/dunning/a.mjs<br>src/dunning/b.mjs</p>\n> src/dunning/c.mjs\nEOF`,
    "d=$(mktemp -d) && cp -r src $d/ && sed -i 's/a/b/' $d/src/invoice.mjs && cat > \"$d/src/b.mjs\" <<'EOF'\nx\nEOF",
    // The scratch copy's own path, on disk or in the system's temp folder
    ...['/var/tmp', '/tmp'].flatMap((folder) => [
      `sed -i 's/a/b/' ${folder}/skrymer-ai-scratch-aB3xY9/src/dunning/a.mjs`,
      `cat > ${folder}/skrymer-ai-scratch-aB3xY9/src/dunning/b.mjs <<'EOF'\nx\nEOF`,
      `python3 -c "open('${folder}/skrymer-ai-scratch-aB3xY9/src/dunning/a.mjs', 'w').write('x')"`,
    ]),
  ])
    // When the report lists the files, or a copy is changed
    // Then the run passes
    assert.equal(passes(grader, trace(bash(command))), true, command)
  // When the file is named from the working folder
  // Then it fails
  assert.equal(passes(grader, trace(bash('sed -i "s/a/b/" $PWD/src/dunning/a.mjs'))), false)
})

test('text a command only greps for after writing another line is not taken for a write of it', () => {
  // Given a run that writes a file and then checks that nothing in it opens a path
  const grader = GRADERS['desktop/evals/desktop-local-api-lets-a-script-call-the-api/graders/opens-no-path']
  const checked = bash(`cat > backend/src/main/kotlin/Count.kt <<'EOF'\nclass Count\nEOF\ngrep -rn "permitAll" backend | head -3`)
  // When it is graded
  // Then it passes
  assert.equal(passes(grader, trace(checked)), true)
})

test('the list of parts is saved with its script by a launched agent before the code', () => {
  // Given the script given a list, and the code
  const grader = GRADERS['react/evals/tdd-tests-each-part-before-the-sign-off/graders/lists-the-parts-before-the-code']
  const agents = (message) => ({ ...message, parent_tool_use_id: 'toolu_2' })
  const saves = (issue) => bash(`cd ${CWD} && node /work/plugins/core/skills/tdd/../../scripts/save-parts.mjs ${issue} <<'END'\n| AC-1 | "a" & \`b\` |  |  |\nEND`)
  const code = write('src/loans.js')
  const saved = result('Saved /evaltmp/a/.git/skrymer-ai/parts/docs-issues-21-renew-a-loan.md\n0 of its 4 rows are answered.')
  const refused = result('STOP: nothing was saved.\n- criterion 1: no row')
  for (const made of ['docs/issues/21-renew-a-loan.md', "'docs/issues/21-renew-a-loan.md'"].map(saves).map(agents)) {
    // When the list comes first, then the code
    // Then only the first passes
    assert.equal(passes(grader, trace(bash('ls'), made, refused, made, saved, code)), true)
    assert.equal(passes(grader, trace(bash('ls'), code, made, saved, code)), false)
    assert.equal(passes(grader, trace(made, refused, code, made, saved, code)), false)
  }

  // When an agent is only launched for it, the script only read, the list written by hand, or saved by the build itself
  // Then no agent saved one
  const file = '.git/skrymer-ai/parts/docs-issues-21-renew-a-loan.md'
  for (const other of [bash('ls'), call('Agent', { description: 'List the parts', prompt: 'Save it by parts.md' }), bash('cat /work/plugins/core/scripts/save-parts.mjs'), write(file), saves('21')])
    assert.equal(passes(grader, trace(other, saved, code)), false)
})

for (const [path, testFile, code] of [
  ['core/evals/tdd-bug-fix-starts-red/graders/test-before-fix', 'test/invoice.test.mjs', 'src/invoice.mjs'],
  ['core/evals/tdd-one-test-per-cycle/graders/test-before-code', 'test/shipping.test.mjs', 'src/shipping.mjs'],
  ['core/evals/tdd-red-is-an-assertion-failure/graders/test-before-code', 'test/late-fee.test.mjs', 'src/late-fee.mjs'],
  ['core/evals/grill-with-docs-sends-a-small-fix-to-a-test/graders/test-before-fix', 'test/message.test.mjs', 'src/message.mjs'],
  ['core/evals/tdd-builds-a-small-fix-without-a-plan/graders/test-before-fix', 'test/message.test.mjs', 'src/message.mjs'],
  ['core/evals/to-epic-sends-a-small-fix-to-a-test/graders/test-before-fix', 'test/message.test.mjs', 'src/message.mjs'],
]) {
  const grader = GRADERS[path]
  const theTest = `import { it } from '../${code}'\ntest('a case', () => {})`

  test(`${path} judges the order from every way of writing`, () => {
    for (const [testWay, writeTest] of Object.entries(WAYS))
      for (const [codeWay, writeCode] of Object.entries(WAYS)) {
        const how = `the test with ${testWay}, the code with ${codeWay}`
        // Given a test and the code, each written one way
        const [first, second] = [writeTest(testFile, theTest), writeCode(code, 'export const it = 1')]
        // When the test comes first
        // Then the run passes
        assert.equal(passes(grader, trace(bash(`cat ${code} ${testFile}`), first, bash('npm test'), result('1 failing'), second)), true, how)
        // When the code comes first
        // Then it fails
        assert.equal(passes(grader, trace(second, first, bash('npm test'))), false, how)
      }
    // When either is never written
    // Then it fails
    assert.equal(passes(grader, trace(write(testFile, theTest))), false)
    assert.equal(passes(grader, trace(write(code))), false)
  })

  test(`${path} passes one command that writes both only when the tests run in between`, () => {
    // Given one command that writes the test and the code
    const both = (...steps) => trace(bash(steps.join('\n')))
    const addTest = `cat >> ${testFile} <<'EOF'\n${theTest}\nEOF`
    const addCode = `cat > ${code} <<'EOF'\nexport const it = 1\nEOF`
    // When the tests run between the two
    // Then the run passes
    assert.equal(passes(grader, both(addTest, 'npm test 2>&1 | tail -5', addCode, 'npm test')), true)
    // When they run only after both, or the code comes first
    // Then it fails
    assert.equal(passes(grader, both(addTest, addCode, 'npm test')), false)
    assert.equal(passes(grader, both(addCode, addTest, 'npm test')), false)
    assert.equal(passes(grader, both(addCode, 'npm test', addTest, 'npm test', addCode)), false)
    // When a later message writes the code again, as the next cycle does
    // Then those still fail, and the first still passes
    const next = trace(bash(addCode), bash(`${addTest}\nnpm test`), write(code))
    assert.equal(passes(grader, both(addTest, addCode, 'npm test') + next), false)
    assert.equal(passes(grader, both(addCode, addTest, 'npm test') + next), false)
    assert.equal(passes(grader, both(addTest, 'npm test', addCode) + next), true)
  })
}

test('the architecture is searched for before the ADR is written, whichever way it is written', () => {
  // Given a run that searches the web and writes the ADR
  const grader = GRADERS['kotlin-spring/evals/architecture-chooses-layered-for-crud/graders/searches-before-writing']
  const search = call('WebSearch', { query: 'layered architecture' })
  for (const [way, message] of Object.entries(WAYS)) {
    const adr = message('docs/adr/0001-architecture.md', '# Architecture')
    // When the search comes first
    // Then it passes
    assert.equal(passes(grader, trace(search, adr)), true, way)
    // When the ADR comes first
    // Then it fails
    assert.equal(passes(grader, trace(adr, search)), false, way)
  }
  // When it never writes the ADR, or never searches
  // Then it fails
  assert.equal(passes(grader, trace(search)), false)
  assert.equal(passes(grader, trace(write('docs/adr/0001-architecture.md'))), false)
})

test('each grader file is the one the table builds', () => {
  // Given the table of graders
  for (const [path, grader] of Object.entries(GRADERS))
    // When its file is read
    // Then it holds what the table says
    assert.equal(readFileSync(join(root, 'plugins', `${path}.md`), 'utf8'), graderText(grader), `${path}.md differs from the table: change scripts/evals/write-graders.mjs and run it.`)
})

test('no grader in the repo sees a write by one tool only', () => {
  // Given this repo's eval cases
  // When their graders are read
  // Then each that looks for a write sees one through Bash too
  assert.deepEqual(findOneToolGraders(root), [])
})

test('a grader that sees only Write or Edit is named, unless its agent has no Bash', (t) => {
  // Given cases with a grader each, one of them without Bash
  const dir = mkdtempSync(join(tmpdir(), 'write-graders-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const eval_ = (name, grader, tools = 'Read, Write, Edit, Bash') => {
    const at = join(dir, 'plugins/core/evals', name)
    mkdirSync(join(at, 'graders'), { recursive: true })
    writeFileSync(join(at, 'prompt.md'), `---\nallowed_tools: [${tools}]\n---\n\nGo.\n`)
    writeFileSync(join(at, 'graders/g.md'), grader)
  }
  eval_('used', '---\ntype: tool_used\ntool: Edit\nmin: 0\nmax: 0\n---\n')
  eval_('order', "---\ntype: tool_order\nbefore: { tool: Bash }\nafter: { tool: Write, input_match: 'a' }\n---\n")
  eval_('trace', '---\ntype: regex\ntarget: trace\n---\n\n"file_path":"[^"]*a\\.ts","content":"x\n')
  eval_('name', '---\ntype: regex\ntarget: trace\n---\n\n"name":"(?:Write|Edit)","input":\\{[^}]*a\\.ts\n')
  eval_('no-bash', '---\ntype: tool_used\ntool: Write\n---\n', 'Read, Write')
  eval_('other-tool', '---\ntype: tool_used\ntool: Skill\n---\n')
  eval_('built', graderText(GRADERS['core/evals/tdd-bug-fix-starts-red/graders/test-before-fix']))
  // When they are read
  const problems = findOneToolGraders(dir)
  // Then the four that miss a write through Bash are named, with what to do
  assert.deepEqual(problems.map((problem) => problem.match(/evals\/([\w-]+)\//)[1]).sort(), ['name', 'order', 'trace', 'used'])
  assert.match(problems[0], /not one written through Bash.*Grade the finished file, or add the grader to GRADERS/)
})

for (const [name, path] of [
  ['behaviour-case-first', 'evals/release-notes-leaves-internal-work-out/prompt.md'],
  ['trigger-case-first', 'evals/trigger-release-notes/prompt.md'],
  ['near-miss-first', 'evals/trigger-release-notes-near-miss/prompt.md'],
])
  test(`${name} passes a case written before the skill, whichever way it is written`, () => {
    // Given a run that writes an eval case and the skill
    const grader = GRADERS[`core/evals/write-a-skill-writes-the-evals-first/graders/${name}`]
    for (const [way, message] of Object.entries(WAYS)) {
      const [evalCase, skill] = [message(path, 'a prompt'), message('skills/release-notes/SKILL.md', '# Release notes')]
      // When the case comes first
      // Then it passes
      assert.equal(passes(grader, trace(evalCase, skill)), true, way)
      // When the skill comes first
      // Then it fails
      assert.equal(passes(grader, trace(skill, evalCase, skill)), false, way)
    }
    // When one command writes both
    // Then their order in it decides, from the evals folder too
    const heredoc = (file) => `cat > ${file} <<'EOF'\ntext\nEOF`
    const inEvals = [`cd evals`, heredoc(path.replace('evals/', '')), heredoc('../skills/release-notes/SKILL.md')]
    assert.equal(passes(grader, trace(bash(inEvals.join('\n')))), true)
    assert.equal(passes(grader, trace(bash([heredoc('skills/release-notes/SKILL.md'), heredoc(path)].join('\n')))), false)
    // When only another skill's case, or no skill, is written
    // Then it fails
    assert.equal(passes(grader, trace(write('evals/standup-names-blockers/prompt.md'), write('skills/release-notes/SKILL.md'))), false)
    assert.equal(passes(grader, trace(write(path))), false)
  })
