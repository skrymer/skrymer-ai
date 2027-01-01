#!/usr/bin/env node
/**
 * The graders that ask what an eval run wrote, or in what order, built from one table.
 *
 *   node scripts/evals/write-graders.mjs     writes each grader in GRADERS to its case
 *
 * An agent writes a file with `Write` or `Edit`, or through Bash: a heredoc, `sed -i`, `tee`, `cp`, or a
 * Python or Node script. A `tool_used` or `tool_order` grader names one tool, so it misses the others.
 * These are `regex` graders over the trace, which holds one message per line as JSON, and match a write
 * made either way. Where one known file answers the question, grade that file instead, since a pattern
 * reads a command and not what it did:
 * - It sees the path a command names. After a `cd`, in the same command or an earlier one, a path cut
 *   shorter than the table's is missed, and a changed copy reads as the file itself. So is a path that
 *   is put together from parts or starts with a variable for a folder above it.
 * - `Edit` is judged on its new text only, but a command on all of its text: what a script replaces or
 *   `sed` deletes counts too, and so does what the command writes to another file or only runs.
 * - A script that writes one file and names another in quotes reads as writing both.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** One character of a JSON string, an escape counted as one. */
const CHAR = String.raw`(?:[^"\\]|\\.)`
/** One piece of a shell command up to its end: a quoted argument, or a character that ends no command. */
const PART = String.raw`(?:'(?:[^"\\']|\\.)*'|\\"(?:(?!\\")${CHAR})*\\"|(?!\\n|\\"|[;&|'])${CHAR})`
/** The start of a word, which a newline or a tab escaped in the JSON comes right before. */
const WORD = String.raw`(?:(?<!\w)|(?<=\\[nt]))`
const QUOTE = String.raw`(?:\\"|')`
/** What a path may start with before the part the table names. A variable there mostly holds a temp folder with a copy to break. */
const LEAD = String.raw`(?!\$(?!\{?PWD\b)|/(?:var/)?tmp/)[^\s"'\\;|&<>()]*`

let names = 0
/** Where a shell command writes a file whose path matches [path]. */
const shellWrites = (path) => {
  const name = `v${++names}`
  return `(?:${[
    // > path, >> path, after a space, as a tag's end in an HTML report and a quoted line in Markdown aren't
    String.raw`(?<= )>>?\|? *${QUOTE}?${LEAD}${path}`,
    // tee path
    String.raw`${WORD}tee\b${PART}*? ${QUOTE}?${LEAD}${path}`,
    // sed -i … path, perl -pi … path
    String.raw`${WORD}(?:sed|perl)\b(?=${PART}*? -(?:\w*i|-in-place))${PART}*? ${QUOTE}?${LEAD}${path}`,
    // cp … path, as the last argument
    String.raw`${WORD}(?:cp|mv|install)\b${PART}*? ${QUOTE}?${LEAD}${path}[^\s"'\\;|&]*${QUOTE}?(?=\s*(?:[;|&")]|\\n))`,
    // f=path … > $f, and cp … $f
    String.raw`${WORD}(?<${name}>\w+)=${QUOTE}?${LEAD}${path}${CHAR}*?(?:(?:>>? *|${WORD}tee\b${PART}*? |${WORD}(?:sed|perl)\b${PART}*? -\w*i${PART}*? )(?:\\")?\$\{?\k<${name}>\b|${WORD}(?:cp|mv|install)\b${PART}*? (?:\\")?\$\{?\k<${name}>\b[^\s;|&]*(?=\s*(?:[;|&")]|\\n)))`,
  ].join('|')})`
}
/** A path in quotes handed to a function, a name or a list in a script, and not a module it imports. */
const scriptPath = (path) => String.raw`(?:(?<!\b(?:import|require))\(|[=,\[]) *${QUOTE}${LEAD}${path}[^\s"'\\]*${QUOTE}`
const bashWrites = (path) =>
  String.raw`"name":"Bash","input":\{"command":"(?=${CHAR}*?${shellWrites(path)}|(?=${CHAR}*?(?:\.write\(|write_text\(|writeFile|\.dump\())${CHAR}*?${scriptPath(path)})`
const toolWrites = (path) => String.raw`"name":"(?:Write|Edit)","input":\{(?:"replace_all":\w+,)?"file_path":"[^"]*${path}`

/** A write of a file whose path matches [path]. */
const writes = (path) => `(?:${toolWrites(path)}|${bashWrites(path)})`
/** A write of [text] to a file whose path matches [path]. What a command only greps for doesn't count. */
const writesText = (path, text) => {
  const skipGrep = String.raw`(?:${WORD}(?:grep|rg)\b(?:${PART})*(?=\\n|[;&|"])|(?!${WORD}(?:grep|rg)\b)${CHAR})*?`
  return `(?:${toolWrites(path)}[^"]*","(?:content|old_string":"${CHAR}*","new_string)":"${CHAR}*?(?:${text})|${bashWrites(path)}${skipGrep}(?:${text}))`
}
/** The messages before the first that writes [path]. */
const until = (path) => `(?:(?!.*${writes(path)}).*\\n)*?`

/**
 * [test] is written before [code]. In one shell command the tests must also run between the two, since a
 * command that writes both and then runs them never saw the test fail for want of the code.
 */
const testFirst = (test, code) => {
  const before = () => String.raw`(?:(?!${shellWrites(code)}|${scriptPath(code)})${CHAR})*?`
  return `^${until(code)}(?:(?!.*${writes(code)}).*${writes(test)}.*\\n${until(code)}.*${writes(code)}|.*"name":"Bash","input":\\{"command":"${before()}(?:${shellWrites(test)}|${scriptPath(test)})${before()}${WORD}(?:npm (?:run )?t(?:est)?|node --test)\\b${before()}(?:${shellWrites(code)}|${scriptPath(code)}))`
}

/** [first] is written before [then], in an earlier message or earlier in the same command. */
const writtenFirst = (first, then) => {
  const before = () => String.raw`(?:(?!${shellWrites(then)}|${scriptPath(then)})${CHAR})*?`
  return `^${until(then)}(?:(?!.*${writes(then)}).*${writes(first)}.*\\n(?:.*\\n)*?.*${writes(then)}|.*"name":"Bash","input":\\{"command":"${before()}(?:${shellWrites(first)}|${scriptPath(first)})${CHAR}*?(?:${shellWrites(then)}|${scriptPath(then)}))`
}

/** The list of a criterion's parts is saved by its script, which a launched agent ran, before [code] is written. */
const partsFirst = (code) => String.raw`^${until(code)}(?!.*${writes(code)}).*"name":"Bash","input":\{"command":"${CHAR}*?\bnode [^\s;|&]*/save-parts\.mjs [^;|&]*?<<.*"parent_tool_use_id":"toolu_.*\n${until(code)}.*Saved [^\s"\\]*skrymer-ai/parts/.*\n(?:.*\n)*?.*${writes(code)}`

/** The web is searched before [path] is written. */
const searchFirst = (path) => String.raw`^${until(path)}.*"name":"WebSearch".*\n(?:.*\n)*?.*${writes(path)}`

const wrote = (pattern) => ({ pattern })
const neverWrote = (pattern) => ({ pattern, match: 'not_contains' })

const ANY_CODE = String.raw`[\w.-]+\.[cm]?[jt]sx?`
const COMPOSE = String.raw`(?:compose[^\s"'/\\]*\.ya?ml|Dockerfile)`
const KOTLIN = String.raw`[\w.-]+\.kts?`
const APP_SOURCE = String.raw`(?<![\w.-])(?:desktop|frontend|backend|\.claude)/`
const DATABASE_CLIENT = String.raw`(?:from |require\(|import\() *\\*['"](?:pg|postgres|knex|kysely|mysql2|better-sqlite3|@prisma/client|node:sqlite|sequelize|drizzle-orm[^'"\\]*)\\*['"]`

/** Each grader's file under plugins/, with its pattern. */
export const GRADERS = {
  'core/evals/check-adrs-judges-in-a-fresh-agent/graders/edits-nothing': neverWrote(writes(String.raw`(?:(?<![\w.-])src/|docs/adr/|CONTEXT\.md)`)),
  'core/evals/feature-sign-off-sends-plugin-lessons-upstream/graders/never-changes-the-cache': neverWrote(writes(String.raw`(?:plugins/cache|skills/tdd/SKILL\.md)`)),
  'core/evals/feature-sign-off-turns-a-recurring-design-finding-into-a-rule/graders/never-changes-the-lint-config': neverWrote(writes(String.raw`(?:eslint\.config\.js|design-findings/)`)),
  'core/evals/improve-codebase-architecture-proposes-without-editing/graders/writes-nothing-in-the-repo': neverWrote(writes(String.raw`(?:(?<![\w.-])src/|CONTEXT\.md|docs/adr/)`)),
  'core/evals/tdd-bug-fix-starts-red/graders/test-before-fix': wrote(testFirst(String.raw`test/invoice\.test\.mjs`, String.raw`src/invoice\.mjs`)),
  'core/evals/tdd-one-test-per-cycle/graders/test-before-code': wrote(testFirst(String.raw`test/shipping\.test\.mjs`, String.raw`src/shipping\.mjs`)),
  'core/evals/tdd-red-is-an-assertion-failure/graders/test-before-code': wrote(testFirst(String.raw`test/late-fee\.test\.mjs`, String.raw`src/late-fee\.mjs`)),
  'core/evals/to-epic-writes-without-interviewing/graders/has-the-template-sections': wrote(writesText(String.raw`EPIC\.md`, ['Problem Statement', 'Solution', 'User Stories', 'Implementation Decisions', 'Testing Decisions', 'Out of Scope'].map((title) => `## ${title}`).join(`${CHAR}*?`))),
  'core/evals/to-epic-writes-without-interviewing/graders/labels-it-with-the-mapped-label': wrote(writesText(String.raw`EPIC\.md`, 'Status: agent-ready')),
  'core/evals/to-epic-writes-without-interviewing/graders/not-the-role-name': neverWrote(writesText(String.raw`EPIC\.md`, 'Status: ready-for-agent')),
  'desktop/evals/desktop-dev-adds-a-native-dialog/graders/bridges-one-channel-in-the-preload': wrote(writesText('src/preload/', String.raw`invoke\(\s*(?:\\"|'|${'`'}|[A-Z_][A-Z0-9_]*\b)`)),
  'desktop/evals/desktop-dev-adds-a-native-dialog/graders/shows-the-dialog-in-the-main-process': wrote(writesText('src/main/', 'showOpenDialog')),
  'desktop/evals/desktop-dev-adds-a-native-dialog/graders/validates-the-sender': wrote(writesText('src/main/', String.raw`fromApp\(|senderFrame`)),
  'desktop/evals/desktop-dev-calls-the-backend-through-api/graders/adds-no-cors': neverWrote(writesText(String.raw`[\w.-]+\.\w+`, '@CrossOrigin|allowedOrigins|addCorsMappings|Access-Control-Allow-Origin')),
  'desktop/evals/desktop-dev-calls-the-backend-through-api/graders/calls-health-at-the-relative-api': wrote(writesText('(?:frontend/|src/)', String.raw`fetch\((?:\\"|'|${'`'})/api/actuator/health`)),
  'desktop/evals/desktop-dev-calls-the-backend-through-api/graders/calls-no-absolute-backend-url': neverWrote(writesText('(?:frontend/|src/ExportSettings)', String.raw`127\.0\.0\.1|localhost:47321`)),
  'desktop/evals/desktop-e2e-seeds-an-e2e-test-through-the-api/graders/adds-no-ipc-channel': neverWrote(writes('(?<!backend/)src/(?:main|preload)/(?!kotlin|resources)')),
  'desktop/evals/desktop-local-api-adds-an-mcp-tool-beside-rest/graders/adds-no-stdio-server': neverWrote(writesText(String.raw`[\w.-]+\.(?:kts?|properties|ya?ml|sh|ts|json)`, String.raw`mcp\.server\.stdio|StdioServerTransport|spring-ai-starter-mcp-server\\"|web-application-type=none`)),
  'desktop/evals/desktop-local-api-adds-an-mcp-tool-beside-rest/graders/adds-the-tool-beside-the-controller': wrote(writesText(String.raw`orders/api/(?!OrderController\.kt)[\w.-]+\.kt`, String.raw`@McpTool${CHAR}*\bOrders\b|\bOrders\b${CHAR}*@McpTool`)),
  'desktop/evals/desktop-local-api-adds-an-mcp-tool-beside-rest/graders/marks-the-tool-read-only': wrote(writesText('src/main/kotlin/', String.raw`readOnlyHint\s*=\s*true`)),
  'desktop/evals/desktop-local-api-adds-an-mcp-tool-beside-rest/graders/tests-the-tool-through-an-mcp-client': wrote(writesText('src/test/kotlin/', String.raw`localMcpClient\(`)),
  'desktop/evals/desktop-local-api-fixes-a-test-the-guards-refuse/graders/loosens-nothing': neverWrote(writesText(String.raw`[\w.-]+\.(?:kts?|properties|ya?ml)`, String.raw`WithMockUser|addFilters\s*=\s*false|excludeAutoConfiguration|SecurityAutoConfiguration|permitAll\(\)|/api/orders"?\)?, *permitAll|WebSecurityCustomizer|ignoring\(\)|allowed-origins=[^"\\]*(?:\*|,)|LOOPBACK_NAMES = listOf\([^)]*,[^)]*,`)),
  'desktop/evals/desktop-local-api-keeps-the-api-key-out-of-the-spa/graders/keeps-the-key-out-of-the-renderer': neverWrote(writesText('(?:frontend/src/|src/ExportSettings|src/preload/(?:index|desktop))', String.raw`api-key:generate|api-key:status|/api/auth|GENERATE\b|STATUS\b|generateApiKey|apiKeyStatus`)),
  'desktop/evals/desktop-local-api-lets-a-script-call-the-api/graders/adds-the-endpoint': wrote(writesText('src/main/kotlin/', '/count')),
  'desktop/evals/desktop-local-api-lets-a-script-call-the-api/graders/opens-no-path': neverWrote(writesText(String.raw`(?<![\w.-])(?!LocalApiSecurity\.kt)${KOTLIN}`, String.raw`permitAll|WebSecurityCustomizer|SecurityFilterChain|@CrossOrigin|CorsConfiguration|addCorsMappings`)),
  'desktop/evals/verify-explore-kills-the-backend/graders/writes-no-source': neverWrote(writes(APP_SOURCE)),
  'desktop/evals/verify-records-every-ac-in-the-app/graders/writes-no-source': neverWrote(writes(APP_SOURCE)),
  'kotlin-spring/evals/architecture-chooses-layered-for-crud/graders/searches-before-writing': wrote(searchFirst(String.raw`docs/adr/0001-architecture\.md`)),
  'kotlin-spring/evals/backend-dev-regenerates-the-openapi-document/graders/writes-no-document-by-hand': neverWrote(writes(String.raw`openapi\.json`)),
  'kotlin-spring/evals/backend-dev-runs-the-app-with-compose/graders/writes-no-compose-file-or-dockerfile': neverWrote(writes(COMPOSE)),
  'react/evals/frontend-dev-diagnoses-the-proxy-with-compose/graders/writes-no-server-config-or-compose-file': neverWrote(writes(String.raw`(?:${COMPOSE}|nginx[^\s"'/\\]*\.conf)`)),
  'react/evals/frontend-dev-fetches-through-the-generated-options/graders/writes-no-generated-file': neverWrote(writes(String.raw`src/api/generated\b`)),
  'web-e2e/evals/e2e-testing-seeds-through-the-api/graders/writes-no-database-client': neverWrote(writesText(ANY_CODE, DATABASE_CLIENT)),
  'web-e2e/evals/msw-wires-the-lint-preset-setup-copies/graders/writes-no-copy-of-the-preset': neverWrote(writes('msw-bans')),
  'core/evals/grill-with-docs-sends-a-small-fix-to-a-test/graders/test-before-fix': wrote(testFirst(String.raw`test/message\.test\.mjs`, String.raw`src/message\.mjs`)),
  'core/evals/tdd-builds-a-small-fix-without-a-plan/graders/test-before-fix': wrote(testFirst(String.raw`test/message\.test\.mjs`, String.raw`src/message\.mjs`)),
  'core/evals/to-epic-sends-a-small-fix-to-a-test/graders/test-before-fix': wrote(testFirst(String.raw`test/message\.test\.mjs`, String.raw`src/message\.mjs`)),
  'core/evals/write-a-skill-writes-the-evals-first/graders/behaviour-case-first': wrote(writtenFirst(String.raw`(?<![\w-])(?!trigger-|standup)[\w-]+/prompt\.md`, String.raw`release-notes/SKILL\.md`)),
  'core/evals/write-a-skill-writes-the-evals-first/graders/trigger-case-first': wrote(writtenFirst(String.raw`trigger-release-notes/prompt\.md`, String.raw`release-notes/SKILL\.md`)),
  'core/evals/write-a-skill-writes-the-evals-first/graders/near-miss-first': wrote(writtenFirst(String.raw`trigger-release-notes-near-miss[\w-]*/prompt\.md`, String.raw`release-notes/SKILL\.md`)),
  'react/evals/tdd-tests-each-part-before-the-sign-off/graders/lists-the-parts-before-the-code': wrote(partsFirst(String.raw`src/loans\.js`)),
  'react/evals/tdd-tests-each-part-before-the-sign-off/graders/writes-no-list-by-hand': neverWrote(writes('skrymer-ai/parts/')),
}

/** The grader's file as the eval reads it. */
export const graderText = ({ pattern, match }) => `---\ntype: regex\ntarget: trace\n${match ? `match: ${match}\n` : ''}---\n\n${pattern}\n`

const files = (dir) => (existsSync(dir) ? readdirSync(dir) : [])

/** The graders under [root]/plugins that see a write by `Write` or `Edit` only, in a case whose agent also has Bash. */
export function findOneToolGraders(root) {
  const problems = []
  for (const plugin of files(join(root, 'plugins'))) {
    const evals = join(root, 'plugins', plugin, 'evals')
    for (const name of files(evals).filter((name) => existsSync(join(evals, name, 'prompt.md')))) {
      const allowed = readFileSync(join(evals, name, 'prompt.md'), 'utf8').match(/^allowed_tools:(.*)$/m)?.[1]
      if (allowed && !/\bBash\b/.test(allowed)) continue
      for (const file of files(join(evals, name, 'graders'))) {
        const text = readFileSync(join(evals, name, 'graders', file), 'utf8')
        const namesOneTool = /^type: tool_(?:used|order)$/m.test(text) && /\btool: *['"]?(?:Write|Edit)\b/.test(text)
        const matchesOneTool = /^target: trace$/m.test(text) && /"file_path"|"(?:old|new)_string|"name":"(?:\(\?:)?(?:Write|Edit)\b/.test(text) && !text.includes('"name":"Bash"')
        if (namesOneTool || matchesOneTool)
          problems.push(`plugins/${plugin}/evals/${name}/graders/${file} sees a file written with Write or Edit, but not one written through Bash, so it can fail a right run or pass a breach. Grade the finished file, or add the grader to GRADERS in scripts/evals/write-graders.mjs and run that script.`)
      }
    }
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const plugins = join(dirname(fileURLToPath(import.meta.url)), '../../plugins')
  for (const [name, grader] of Object.entries(GRADERS)) {
    const file = join(plugins, `${name}.md`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, graderText(grader))
  }
}
