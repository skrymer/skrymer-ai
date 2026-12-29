import { readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The Konsist the architecture tests are written against. */
/** The build step's readiness probe: the Docker host Testcontainers would use answers (skrymer-ai ADR 0042). */
const DOCKER_READY = join(dirname(fileURLToPath(import.meta.url)), 'scripts', 'docker-ready.mjs')

const KONSIST_VERSION = '0.18.1'

/** The Java version the wizard asks Initializr for, which its build then gives its toolchain. */
const CREATED_JAVA = 25

/** The JDK mise installs for the Java [version]: Temurin's, which mise picks for a bare version too (https://mise.jdx.dev/lang/java.html). */
const jdk = (version) => `temurin-${version}`

/** A root's build file, in the order a step by hand names one. */
const BUILD_FILES = ['build.gradle.kts', 'build.gradle']

/** A Gradle build's settings file, by either DSL. */
const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle']

/** The project's own kotlin-lsp plugin, which setup writes where a root's build isn't at the project's top. */
const KOTLIN_ROOTS_PLUGIN = 'kotlin-lsp-roots'

/**
 * The file kotlin-lsp imports the Gradle build of [root] from: the settings file of the nearest folder at
 * or above it, as Gradle finds a module's build
 * (https://docs.gradle.org/current/userguide/settings_file_basics.html), else its own build file, or null
 * when it has none.
 */
function gradleBuildOf(root, read) {
  const start = posix.normalize(root || '.')
  for (let dir = start; ; dir = posix.dirname(dir)) {
    const settings = SETTINGS_FILES.map((file) => posix.join(dir, file)).find((file) => read(file) !== null)
    if (settings) return settings
    if (dir === posix.dirname(dir)) break
  }
  return BUILD_FILES.map((file) => posix.join(start, file)).find((file) => read(file) !== null) ?? null
}

/**
 * The manifest of the plugin that has kotlin-lsp import each Gradle build of the kotlin-spring [roots], read
 * with [read], or null when the only build is the one at the project's top. The server imports a build by
 * itself only from the folder the session starts in, so with the official plugin it finds none below it, and
 * find-references is silently empty (ADR 0069). The server expands `$PROJECT_DIR$` to that folder
 * (https://www.jetbrains.com/help/intellij-vscode/Project-import.html).
 */
function kotlinRootsPlugin(roots, read) {
  const builds = [...new Set(roots.map((root) => gradleBuildOf(root, read)).filter(Boolean))].sort()
  if (!builds.some((build) => build.includes('/'))) return null
  return {
    name: KOTLIN_ROOTS_PLUGIN,
    description: "kotlin-lsp, importing the Gradle build of each kotlin-spring root. /core:setup writes this file from the project config's roots.",
    lspServers: {
      'kotlin-lsp': {
        command: 'kotlin-lsp',
        args: ['--stdio'],
        extensionToLanguage: { '.kt': 'kotlin', '.kts': 'kotlin' },
        startupTimeout: 120_000,
        initializationOptions: { projects: builds.map((build) => ({ type: 'gradle', path: `file:///$PROJECT_DIR$/${build.split('/').map(encodeURIComponent).join('/')}` })) },
      },
    },
  }
}

/** Every Gradle file and version catalog, where a dependency can be named. */
const GRADLE_FILES = /(?:^|\/)(?:[^/]+\.gradle(?:\.kts)?|[^/]+\.versions\.toml)$/

/** A Kotlin test source in any test source set of any module under a root. */
const TEST_SOURCES = /(?:^|\/)src\/[^/]*[tT]est[^/]*\/.+\.kt$/

/** Where Flyway reads a Spring Boot app's migrations from, under the root (`classpath:db/migration`). */
const MIGRATION_DIR = 'src/main/resources/db/migration'

/**
 * Where jOOQ's generated Kotlin is committed, in each root. A tree of its own, since the task
 * deletes its output directory before every run, and outside `src/main/kotlin`, so the globs for
 * the code written by hand (pitest's scope, the mutation sweep's) never hold it (ADR 0030).
 */
export const JOOQ_SOURCES = 'src/generated/jooq'

/**
 * Where a root commits its REST API's OpenAPI document, which springdoc-openapi generates from the
 * controllers, and the run that writes it: every Gradle test run (ADR 0040). In the root, so a
 * frontend beside it reads `../<root>/openapi.json`; the frontend's client, query options and mocks
 * are generated from it.
 */
export const OPENAPI_DOCUMENT = 'openapi.json'
const OPENAPI_REGENERATE = ['./gradlew', 'test']

/** springdoc-openapi's API starter, without Swagger UI: its 3.x line is built on Spring Boot 4.2 (https://github.com/springdoc/springdoc-openapi/releases/tag/v3.3.0). */
const SPRINGDOC = { module: 'org.springdoc:springdoc-openapi-starter-webmvc-api', version: '3.3.0' }

/** springdoc-openapi's line for Spring Boot 3, for a project set up by hand: 2.8.17 upgraded to Spring Boot 3.5.13 (https://github.com/springdoc/springdoc-openapi/releases/tag/v2.8.17). */
const SPRINGDOC_BOOT_3 = '2.8.17'

/** A versioned migration's version from its file [name], as Flyway reads it (`V1_1` is `1.1`, `V01` is `1`), else undefined. */
const MIGRATION_VERSION = (name) => /^V(\d+(?:[._]\d+)*)__/.exec(name)?.[1].split(/[._]/).map(BigInt).join('.')

/** The actuator's port in compose, which its environment sets, its health check reads and Prometheus scrapes. */
const MANAGEMENT_PORT = 8081

/** The pack's Grafana dashboards, once read. */
let dashboards

/** The monitoring defaults, under a kotlin-spring root. */
const DEFAULTS = 'src/main/resources/skrymer-ai-defaults.properties'

/**
 * The app's health check: its readiness probe on the management port the defaults set. The JRE
 * image has no curl or wget, so bash's /dev/tcp asks it over plain HTTP.
 */
const READINESS = {
  test: ['CMD-SHELL', `bash -c 'exec 3<>/dev/tcp/127.0.0.1/${MANAGEMENT_PORT} && printf "GET /actuator/health/readiness HTTP/1.0\\r\\n\\r\\n" >&3 && grep -q "\\"status\\":\\"UP\\"" <&3'`],
  interval: '10s',
  timeout: '5s',
  retries: 12,
  start_period: '30s',
}

/**
 * The kotlin-spring pack's default rule fragment. Each `path` and TDD glob is relative to a
 * stack root the project config names, so a project states only its roots. `/core:setup`
 * proposes a root wherever `detect` finds a Gradle build applying Spring Boot, and enables the
 * `lsp` plugins (each naming its language server's `command`, its `install` and the `projectPlugin` setup
 * writes in its place where the roots need one) and the optional `plugins`, declaring the `marketplaces` they come from. A test command matches within one shell command. A prompt rule matches the
 * words of a prompt, whatever the roots. `check` is the build and tests the sign-off and CI run
 * in the root, `lint` the fast check the pre-commit hook runs when the root has staged files,
 * and `test` runs one named test, for the sign-off's red-proof recorder; a stack's own `check`,
 * `lint` or `test` replaces the pack's. `ci` gives the GitHub Actions steps a CI job takes in
 * the root before its `check`: the JDK the build's toolchain names, else 21, and Gradle with its
 * cache. `tools` are what `/core:setup`'s mise.toml pins for the root, each with the build file that
 * pins it, and `dev` the justfile's recipe running the root from source (ADR 0026). `devProfile`
 * gives, from a root's files read with `read`, the `environment` it runs under locally, in that recipe and the
 * local compose override: the dev profile that seeds the database of a root on Flyway (ADR 0027).
 * `architectures` are the stack's architecture variants: each one's name, title and the doc stating
 * its rules, its starter Konsist test (`template`) and the rules (by their bold lead-in) that test
 * enforces, and the app profiles and quality attributes it fits and doesn't, which
 * `/core:architecture` weighs to choose one, and the `dev` environment it adds to the stack's
 * (ADR 0028): the dependency services it `needs` from day one and the local-only `tools` it runs
 * behind a compose profile, which core handles, and the `defaults`, `build` lines and module
 * `documents` the container's hooks read. `/core:setup` writes the default into a project's
 * architecture ADR when it has none. `architectureTest` says where setup writes the starter test
 * of the variant the ADR chooses (the default's when it names none): at `path` in a root none of
 * whose `present` files has one, once one of the project's `dependency` files names Konsist.
 * Until then, setup names the step by hand in the root's `build` file, since it never edits a
 * build file and a test it can't compile would break every other.
 * `migrations` are the root's database migrations: the `files` core's migration gate guards once
 * they are on the default branch, the `version` a file name gives, the `remedy` its refusal prints,
 * and the `scaffold` setup plans for a root on a relational database (see `migrationScaffold`).
 * A relational dependency's `flyway` names Flyway's module for it, its Testcontainers 2 module and
 * container class, and the database's `title`, which the starter migration test is rendered with.
 * `container` is what the stack runs in (unless it `declines` the root, naming why): the root's `dockerfile`, rendered from the build it reads (its training run kept off the dependencies and the event publication registry),
 * its `.dockerignore`, and the app `service` core puts in the compose files, named for its root's
 * folder, or `name` for a root at the top, publishing `port` locally. `dependencies` are the
 * dependency services a `marker` in one of the root's `build` files selects (its Gradle files and
 * version catalogs, submodules' too), each with the `aliases` its service or image goes by in a
 * compose file of the project's own, and only the first `relational` one, with its pinned `image`,
 * `healthcheck`, the `volume` path its data lives at, its own `environment` and the app's
 * `connection` settings in the base compose file, and in the local override its published `port`
 * and the dev credentials (`local`), and for the production overlay its `limits` and the `secret`
 * variable every dev credential is read from instead. One marked `embedded` runs inside the app, as
 * SQLite does, so core gives it no service, connection or wait. The app `service` has a `healthcheck` on its readiness probe,
 * and `metrics`: the port and path Prometheus scrapes, and the Grafana dashboards for them.
 * `files` are the root's other files, given the dependency services it `needs` (none in a root that
 * runs in no container, which so gets no dev config and no ask for Compose support), the `compose`
 * files from the root (the project's `own`, or setup's) and the chosen architecture `variant`: the
 * monitoring defaults with the variant's own, with dependencies the dev config that starts them
 * from the IDE, and the variant's module docs test; one the project has without its `present`
 * lines gets the `todo` instead, or each of its `checks` without its own; one marked `image` only
 * the image needs, so an app that runs in no container gets none. `hand` gives the steps
 * by hand for the root, from the text of every Gradle file in the project (`project`), the root's
 * `files`, `read` and the `variant`, and `suggest`, from the same, what the plan suggests without
 * counting it as drift. Setup writes each file only when the project lacks it.
 *
 * `create` is how the new-project wizard starts a Spring Boot backend in an empty root, in the
 * group and on the database the user picks: Spring Initializr generates it (Kotlin, Gradle's Kotlin DSL, the current
 * Boot, Java 25), with the database's driver, jOOQ, and Flyway and Testcontainers modules among its
 * dependencies, and the wizard then makes the edits setup would list by hand: detekt, Konsist and
 * jOOQ's code generation from the migrations in the build, build info, and the application class
 * loading the monitoring defaults. Initializr's
 * compose file goes, so setup writes the whole stack's. A stack built around the backend may give it
 * `properties` (through its `uses` entry's `with`), which the wizard appends to its
 * application.properties, as a desktop shell sets its port and loopback address.
 */
export default {
  create: {
    title: 'Spring Boot backend',
    why: 'Kotlin on Spring Boot, Flyway migrations on the database you pick, monitored from the first run',
    needs: [
      { command: 'curl', install: 'install curl from your package manager' },
      // Initializr pins Gradle's toolchain to the JDK it is asked for, exactly, and adds no resolver to download one, so the wizard's Gradle run and the hook's first build need that one installed:
      // mise installs it for the project where the machine has mise, and the steps run with it as JAVA_HOME (https://mise.jdx.dev/lang/java.html).
      {
        command: 'java',
        install: `mise use -g java@${jdk(CREATED_JAVA)} (https://mise.jdx.dev), or sdk install java ${CREATED_JAVA}-tem (https://sdkman.io), or any JDK ${CREATED_JAVA}`,
        version: { args: ['-version'], pattern: /version "(\d+)/, exact: CREATED_JAVA },
        mise: { tool: `java@${jdk(CREATED_JAVA)}`, home: 'JAVA_HOME' },
      },
      // A database that runs in the app, SQLite or an embedded PostgreSQL, needs no container for its tests or its jOOQ code generation.
      // Running, too, since the wizard's last step runs the tests, which write the OpenAPI document.
      {
        command: 'docker',
        install: 'install Docker, which the tests run their database in (https://docs.docker.com/engine/install/)',
        ready: { args: ['info'], todo: 'start the Docker daemon (or Docker Desktop): docker info must answer, as the tests run their database in it' },
        when: ({ database }) => !embedded(database),
      },
    ],
    questions: [
      {
        key: 'group',
        header: 'The project’s groupId, such as com.example; the code’s package is made from it and the name',
        placeholder: 'com.example',
        // Maven Central's namespace for an account without a domain (https://central.sonatype.org/publish/requirements/coordinates/).
        default: ({ login }) => (login ? `io.github.${login.toLowerCase()}` : 'com.example'),
        check: groupProblem,
        echo: (group, { name }) => `The code goes in the package ${appPackage(name, group)}.`,
      },
      {
        key: 'database',
        header: 'Which database?',
        options: [
          { label: 'PostgreSQL', value: 'postgres', why: 'the default: the widest SQL and the richest types' },
          { label: 'MySQL', value: 'mysql' },
          { label: 'MariaDB', value: 'mariadb' },
          // Databases the app runs itself, in no container, offered only to a stack that allows them, as the desktop stack does.
          { label: 'SQLite', value: 'sqlite', why: 'the default: one file in the data folder, the smallest app', restricted: true },
          { label: 'PostgreSQL, embedded', value: 'embedded-postgres', why: 'PostgreSQL itself, which the app starts from the binaries it ships: about 30 MB more', restricted: true },
        ],
      },
    ],
    steps: createSteps,
    // The app's context loads the monitoring defaults setup writes, so the test writing the OpenAPI
    // document runs once setup has applied, and the first commit holds the document (ADR 0040).
    settled: () => [{ name: 'Write the OpenAPI document the controllers describe', run: ['./gradlew', '--quiet', 'test', '--tests', '*.OpenApiDocumentTest'] }],
    // Every exact version the scaffold adds to the build, by registry, for the weekly check for new majors (#46).
    // detekt's Kotlin follows detekt, so it isn't a pin of its own.
    get pins() {
      // The codegen plugin is published on the Gradle Plugin Portal only, so it is listed there by its plugin id.
      return {
        maven: { 'com.lemonappdev:konsist': KONSIST_VERSION, 'dev.detekt:detekt-gradle-plugin': DETEKT.version, [SPRINGDOC.module]: SPRINGDOC.version, 'org.springframework.ai:spring-ai-bom': SPRING_AI_VERSION },
        'gradle-plugin': { [JOOQ_PLUGIN.id]: JOOQ_PLUGIN.version },
        // The embedded PostgreSQL's portable build, a GitHub release whose tag is PostgreSQL's version and the build's.
        'github-release': { [POSTGRESQL_BINARIES.repository]: POSTGRESQL_BINARIES.version },
      }
    },
  },
  container: {
    dockerfile: (read, dependencies, { files = [] } = {}) => renderDockerfile(javaVersion(read), [...dependencies, ...registryTraining(rootBuild(read, files))]),
    // A root naming Spring Boot without applying its plugin, such as a library on its BOM, has no boot jar to run.
    declines: (read) => {
      const file = BUILD_FILES.find((each) => read(each) !== null) ?? BUILD_FILES[0]
      if (/\bid\s*\(?\s*["']org\.springframework\.boot["']|alias\s*\(\s*libs\.plugins\.spring[.-]?boot|apply\s+plugin:\s*["']org\.springframework\.boot["']/.test(read(file) ?? '')) return null
      return { path: file, todo: 'applies no Spring Boot plugin here, so it has no boot jar for an image, and setup wrote no Dockerfile. If a convention plugin applies it, or the root runs as an app another way, write its Dockerfile by hand.' }
    },
    // Read when setup asks, so loading the pack for its rules never needs the template.
    get dockerignore() {
      return readFileSync(new URL('container/dockerignore', import.meta.url), 'utf8')
    },
    service: {
      name: 'backend',
      port: 8080,
      // The API a frontend's server proxies to.
      provides: 'api',
      // Set by compose beside the health check that reads them, so tests and the IDE run keep one port.
      environment: { MANAGEMENT_SERVER_PORT: String(MANAGEMENT_PORT), MANAGEMENT_ENDPOINT_HEALTH_PROBES_ENABLED: 'true' },
      healthcheck: READINESS,
      // Longer than the graceful shutdown phase the defaults set (20s), past compose's 10s default.
      stopGracePeriod: '30s',
      // The production overlay's ceiling; the heap takes 75% of the memory.
      limits: { cpus: '1.0', memory: '1g' },
      // The build arguments its image takes, by what each carries: the commit it is built from.
      buildArgs: { GIT_COMMIT: 'commit' },
      // The build contexts its image takes, by the Dockerfile stage each stands in for: the runner's Gradle module cache,
      // as the generated CI step passes it, and as compose passes the one GRADLE_RO_CACHE names, which the stack's job sets.
      // A Dockerfile of the project's own that runs Gradle without the stage gets the `todo`; one copying a jar built elsewhere, none.
      buildContexts: {
        'gradle-ro-cache': {
          ci: '${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2',
          env: 'GRADLE_RO_CACHE',
          used: /\bgradlew\b|^\s*(?:RUN\s+)?gradle\s/m,
          todo: "add setup's empty gradle-ro-cache stage and its read-only mount in the Gradle step, with GRADLE_RO_DEP_CACHE and the retry properties, as the kotlin-spring pack's Dockerfile has them, so CI's image build reads the runner's Gradle cache instead of downloading every dependency from Maven Central again.",
        },
      },
      // Where Prometheus scrapes the app, and the Grafana dashboards written for what it emits.
      metrics: {
        port: MANAGEMENT_PORT,
        path: '/actuator/prometheus',
        // Read once, when setup first asks, so loading the pack for its rules never needs the file.
        get dashboards() {
          dashboards ??= [{ name: 'jvm-http.json', content: readFileSync(new URL('container/grafana/jvm-http.json', import.meta.url), 'utf8') }]
          return dashboards
        },
      },
    },
    files: ({ needs, compose, own, profile, files, read, variant }) => [
      // A root with a dev profile also ignores the seed's missing repeatable migration when run without it, and a variant adds its own defaults.
      {
        path: DEFAULTS,
        content: readFileSync(new URL('container/skrymer-ai-defaults.properties', import.meta.url), 'utf8') + (profile ? SEED_DEFAULTS : '') + (variant?.dev?.defaults?.text ?? ''),
        checks: [
          ...(profile ? [{ present: /^spring\.flyway\.ignore-migration-patterns\s*=/m, todo: `add ${IGNORE_SEED}, so a run without the dev profile starts on a database the dev profile seeded.` }] : []),
          ...(variant?.dev?.defaults ? [variant.dev.defaults] : []),
        ],
      },
      ...(needs.length && compose.length ? [devConfig(compose, own ? [] : needs)] : []),
      ...documenterTest(variant?.dev?.documents, files, read),
    ],
    hand: ({ project, files, read, needs, variant }) => [
      ...buildSteps(project, files, needs),
      ...variantSteps(variant, project, rootBuild(read, files), files),
      ...loadSteps(files, read),
      ...openApiSteps(files, read),
    ],
    suggest: ({ project, files, read, variant }) => [...devtoolsSuggestion(project, files), ...documentsSuggestion(variant?.dev?.documents, project, rootBuild(read, files), files)],
    build: GRADLE_FILES,
    // Declared below the fragment, so read when asked.
    get dependencies() {
      return DEPENDENCIES
    },
  },
  architectures: [
    {
      name: 'layered',
      title: 'Kotlin / Spring backend: layered per domain',
      doc: 'skills/backend-dev/references/architectures/layered.md',
      template: 'skills/backend-dev/references/architectures/layered.ArchitectureTest.kt',
      tested: ['Dependencies point down.', '`web` never reaches `persistence`.', 'Domains talk through their services.', '`shared` stays small.'],
      fits: 'CRUD over forms and tables with simple rules: validation and a few checks per use case, invariants within one entity, rules that rarely change. A small team, modest load.',
      doesNotFit: 'Rules that span entities or change often, which end up spread across services; high write volume or many async integrations, which need events.',
    },
    {
      name: 'domain-modules',
      default: true,
      title: 'Kotlin / Spring backend: domain modules, each with a pure core',
      doc: 'skills/backend-dev/references/architectures/domain-modules.md',
      template: 'skills/backend-dev/references/architectures/domain-modules.ArchitectureTest.kt',
      tested: ['The domain is pure.', 'Dependencies point inward.', 'Domains talk through their services.', '`shared` stays small.'],
      fits: 'Heavy business rules and workflows: invariants spanning entities, rules that change often, several bounded contexts. Synchronous request/response at moderate load.',
      doesNotFit: 'Plain CRUD, where the pure domain only mirrors the tables; high-volume or event-driven workloads, where reads and writes need separate paths and integrations need an outbox.',
      get dev() {
        return DOMAIN_MODULES_DEV
      },
    },
    {
      name: 'event-driven',
      title: 'Kotlin / Spring backend: event-driven, with separate read and write models',
      doc: 'skills/backend-dev/references/architectures/event-driven.md',
      template: 'skills/backend-dev/references/architectures/event-driven.ArchitectureTest.kt',
      tested: ['The domain is pure.', 'Writes and reads take separate paths.', 'Domains talk through events.', 'The broker stays at the edge.', '`shared` stays small.'],
      fits: 'Real-time and event streams, high write or read volume that must scale apart, reads far outnumbering writes over different shapes, many async integrations, eventual consistency between domains accepted.',
      doesNotFit: 'Strong consistency across domains on every read, simple CRUD, or a small team without the operational budget for an outbox, projections and a broker.',
      get dev() {
        return EVENT_DRIVEN_DEV
      },
    },
  ],
  architectureTest: {
    rules: ruleTests,
    path: 'src/test/kotlin/ArchitectureTest.kt',
    // In any test source set of any module under the root, wherever the test was moved.
    // The coding rules' test runs on Konsist too, and stands in for no architecture test.
    present: { files: TEST_SOURCES, contains: /^(?![^]*\bclass\s+CodeRulesTest\b)[^]*\bcom\.lemonappdev\.konsist\b/ },
    // Any Gradle file in the project, so Konsist named by a convention plugin or a version catalog counts.
    dependency: {
      files: GRADLE_FILES,
      contains: /konsist/i,
      build: BUILD_FILES,
      todo:
        `add the Konsist test dependency, testImplementation("com.lemonappdev:konsist:${KONSIST_VERSION}"), then run /core:setup ` +
        'again to write the architecture test. A failing architecture test is fixed in the code, or by amending the ' +
        'architecture ADR; never by weakening the test.',
    },
  },
  detect: { files: ['build.gradle.kts', 'build.gradle'], contains: /org\.springframework\.boot/ },
  lsp: [
    {
      plugin: 'kotlin-lsp@claude-plugins-official',
      command: 'kotlin-lsp',
      install: 'brew install JetBrains/utils/kotlin-lsp, or unzip a release from https://github.com/Kotlin/kotlin-lsp/releases onto the PATH (it needs Java 17 or newer)',
      projectPlugin: { name: KOTLIN_ROOTS_PLUGIN, manifest: kotlinRootsPlugin },
    },
  ],
  // Spring Tools, for its config validation and Spring versions: it indexes no Kotlin (ADR 0024).
  plugins: ['spring-tools@spring-tools-marketplace'],
  marketplaces: { 'spring-tools-marketplace': { source: 'url', url: 'https://cdn.spring.io/spring-tools/release/claude-plugins/marketplace.json' } },
  // The JDK mise.toml pins, at the version the Gradle toolchain pins (ADR 0026).
  tools: (read) => {
    const pin = javaToolchain(read)
    return [{ name: 'java', version: jdk(pin?.version ?? DEFAULT_JAVA), ...(pin && { pin }) }]
  },
  // A root on Flyway runs under the dev profile locally, whose repeatable migration seeds the database (ADR 0027).
  devProfile: (read, files) => devProfile(rootBuild(read, files)),
  // The justfile's recipe running the root from source.
  dev: {
    run: ['./gradlew', 'bootRun'],
    // Compose support named in any Gradle file or version catalog in the project counts, as for the monitoring step by hand.
    doc: ({ name, files, read }) =>
      files.some((file) => GRADLE_FILES.test(file) && /spring-boot-docker-compose/.test(read(file) ?? ''))
        ? `Run ${name} from source; Spring Boot's Docker Compose support starts the services it needs`
        : `Run ${name} from source`,
  },
  // A root generating jOOQ regenerates it first, failing when that changed the classes it found (ADR 0030).
  // It takes a Gradle run of its own: compileKotlin reads the directory the task writes, with no dependency
  // declared, and Gradle fails a run executing both (https://docs.gradle.org/current/userguide/validation_problems.html#implicit_dependency).
  // A root documenting its REST API then builds, the test run regenerating the document, compared the same way (ADR 0040).
  check: (read, { regenerationStep } = {}) => [...(rootGeneratesJooq(read) ? [jooqRegenerated(regenerationStep)] : []), rootDocumentsApi(read) ? openApiBuilt(regenerationStep) : ['./gradlew', 'build']],
  // What the check needs before the sign-off spends anything (skrymer-ai ADR 0042): a root whose tests run
  // in Testcontainers needs the Docker host Testcontainers finds to answer, or the build fails inside the
  // check. The probe finds it as Testcontainers does, DOCKER_HOST, a Podman socket and Testcontainers Cloud
  // included, and needs no docker CLI, as Testcontainers needs none.
  ready: [
    {
      gate: 'check',
      command: 'node',
      args: [DOCKER_READY],
      why: 'the tests run their containers in Testcontainers, which needs a Docker host that answers',
      install: 'start the Docker daemon (or Docker Desktop, Podman or Testcontainers Cloud), and point DOCKER_HOST or ~/.testcontainers.properties at it if it isn\'t on a default socket (https://java.testcontainers.org/supported_docker_environment/); install Docker from https://docs.docker.com/engine/install/ if it is missing',
      when: ({ read }) => usesTestcontainers(read),
      timeout: 10_000,
    },
  ],
  lint: [['./gradlew', 'detekt']],
  // The job's mise step installs the JDK the mise config pins; setup-gradle installs none, and caches Gradle's.
  // The job then runs the check, whose regeneration compares with the tree it found, here the commit, so
  // it fails on drift from what is committed with no Gradle run of CI's own before it (ADR 0030, ADR 0040).
  // Core's step has Gradle retry Maven Central's rate limit for longer, for what that cache lacks (ADR
  // 0056); a core older than the step hands none.
  ci: (root, read, { gradleRetries } = {}) => [{ uses: 'gradle/actions/setup-gradle' }, ...(gradleRetries ? [gradleRetries] : [])],
  // After the check, what it regenerated is compared with the commit again, with core's comparison. The
  // pack's check has regenerated both; one a project names may regenerate nothing, so then jOOQ's task
  // runs first, while the document is written by any check running the tests.
  ciAfter: (root, read, { committed, ownCheck } = {}) => [...(rootGeneratesJooq(read) ? jooqCompared(committed, ownCheck) : []), ...(rootDocumentsApi(read) ? [committed(OPENAPI_DOCUMENT, 'Fail when the committed OpenAPI document differs from what the tests wrote')] : [])],
  // A root on a relational database fetches every branch, so its migration test finds origin's
  // default branch and applies the migrations databases have already applied before its own.
  ciCheckout: (read) => (flywayDatabase(rootBuildText(read)) ? { 'fetch-depth': 0 } : undefined),
  // The build the wizard writes leaves latency tests out of `test` unless this property is set. A build that
  // doesn't read it ignores it.
  test: ['./gradlew', '-PwithPerformance', 'test', '--tests', '{test}'],
  // How `--tests` names one test, which the acceptance ledger is briefed with, and what Gradle prints
  // when the filter matches nothing, which fails the build rather than running no test. The filter
  // selects by class and method while the report names a case as JUnit displays it (a @DisplayName,
  // a parameterised case's `[1] 1`), so red-proof takes the method's cases by their class (byClass).
  testName: {
    form: "the test class's fully qualified name, a dot, and the test method's name as declared, a Kotlin backtick name without its backticks and never a @DisplayName, on one line, as Gradle's --tests filter takes it: com.acme.cart.CartTest.adds an item",
    unknown: 'No tests found for given includes',
    byClass: true,
  },
  // Where a root commits its OpenAPI document and what writes it, for the frontend that generates its client from it (ADR 0040).
  openapi: { document: OPENAPI_DOCUMENT, regenerate: OPENAPI_REGENERATE },
  // Where Gradle writes the JUnit reports the sign-off's red-proof reads.
  testReports: 'build/test-results/test',
  // The files declaring the tests it runs, a module's too. A second Gradle test task is a further runner the stack
  // declares, such as testRunners: { performanceTest: { test: ['./gradlew', 'performanceTest', '--tests', '{test}'],
  // testReports: 'build/test-results/performanceTest', files: ['src/test/**/*PerformanceTest.kt'] } }, named as this is (ADR 0063).
  testFiles: ['**/src/*[tT]est*/**/*.kt'],
  tdd: {
    files: ['src/**/*.kt'],
    // jOOQ's generated classes are no code written by hand, so neither the gates nor the mutation sweep judge them.
    ignore: [`${JOOQ_SOURCES}/**`],
    testCommands: [/\bgradlew\b[^;&|]*\b(?:test|performanceTest|check|build)\b/],
  },
  duplication: {
    tests: ['src/*[tT]est*/**/*.kt'],
    declaration: /@(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b|(?<![\w.])(?:it|test|should)\s*\(\s*"|^\s*"[^"\n]*"\s*\{/,
    formats: ['kotlin'],
    remedy:
      'Use Extract Function, Slide Statements first when the copies are interleaved with other code, ' +
      'or Pull Up Method when they sit in sibling classes.',
  },
  // Versioned migrations only: Flyway reruns a repeatable `R__` one whenever its checksum changes,
  // so editing it is how it is used, while an applied `V` one stops the next start (validateOnMigrate).
  // https://documentation.red-gate.com/fd/migrations-271585107.html
  migrations: {
    files: [`${MIGRATION_DIR}/**/V*`],
    scaffold: migrationScaffold,
    // Flyway reads `V1_1` as `V1.1` and compares each part as a number, so `V01` is `V1`.
    version: (name) => MIGRATION_VERSION(name),
    remedy:
      'Add a new migration with the next version that changes the schema forward, such as ' +
      '`V<next>__<what changes>.sql`; never reuse a version. `flyway repair` is no remedy for an edited migration.',
  },
  // What sends a small change through the full sign-off (core's change-size.mjs), besides core's own
  // list: the app's settings, what its API takes and returns, and who may call it.
  risky: {
    files: ['src/main/resources/{application,bootstrap}*', '**/*Controller*.kt', '**/*{Request,Response,Dto,DTO,View}.kt'],
    lines: /@(?:\w+:)?(?:\w+Mapping|PreAuthorize|PostAuthorize|Secured|RolesAllowed|PermitAll|DenyAll|CrossOrigin|Transactional|ExceptionHandler|ResponseStatus|Column|Table|Entity|JoinColumn|Json\w+)\b|SecurityFilterChain|\b(?:csrf|cors|permitAll|has(?:Any)?(?:Role|Authority))\b/,
  },
  mutation: {
    engine: 'pitest',
    source: ['src/main/kotlin/**/*.kt'],
    targets: pitestTargets,
    run: ['./gradlew', 'mutationTest', '-PmutationTargets={targets}'],
    report: 'build/reports/pitest/mutations.xml',
    // pitest writes its report as it goes, so one that was killed leaves the start of one.
    mutants: (xml, files, read) => {
      if (!/(?:<\/mutations>|<mutations[^>]*\/>)\s*$/.test(xml)) throw new Error('the report is cut short')
      return pitestMutants(xml).map(({ body, status }) => ({ file: pitestFile(body, files, read), ...(NEVER_RAN[status] && { lost: NEVER_RAN[status] }) }))
    },
    // Classes with nothing to mutate, such as an interface, make pitest fail with no report.
    nothingToMutate: /No mutations found/,
    survivors: pitestSurvivors,
    memory: '8G',
    notes: 'skills/backend-dev/references/pitest.md',
  },
  skills: {
    prompts: [
      {
        id: 'kotlin-test-layer',
        pattern: /\bjunit\b|\bkotest\b|\bmockmvc\b|\btestcontainers\b|@?springboottest\b|\bgradlew? test\b|\b(kotlin|backend|spring) tests?\b/i,
        skills: ['kotlin-spring:backend-testing', 'core:tdd'],
        why: 'a backend test is written to the five test layers, one red-green cycle at a time.',
      },
      // After the test rule, so a prompt that also names a test keeps core:tdd within the injector's three reminders.
      {
        id: 'kotlin-migration',
        // A schema change in any common phrasing, but not a framework's migration guide, a zod or JSON schema,
        // a tab or z-index, a not-null assertion, or any prompt naming a .tsx/.jsx file, React, a component or a page.
        pattern:
          /^(?![\s\S]*(?:\.[jt]sx\b|\breact\b|\bcomponents?\b|\bpages?\b))[\s\S]*?(?:\bflyway\b|(?<!\b(?:boot|spring|kotlin|java|jdk|gradle|framework|version|\d) )\bmigrations?\b(?! guides?\b| to\b)|\bmigrat\w* (?:the |a |an )?[\w.]+ (?:columns?|tables?)\b|\bV\d+__\w+|\bR__\w+|(?<!\b(?:zod|json|graphql|openapi|yup|joi|valibot|avro|protobuf)[ -])\bschemas?\b|\b(?:create|add|drop|remove|alter|rename)\w* (?:a |an |the )?(?:new )?(?!(?:sortable|data|html|pivot|responsive|virtual)\b)[\w.]+ (?:tables?|columns?)\b|\bcolumns? (?:on|to|in|from) (?:the |a |an )?(?:\w+ ){0,3}?tables?\b|\b\w+_\w+ columns?\b|\b(?:foreign|primary) keys?\b|\b(?:database|db|composite|unique|partial) index(?:es)?\b|(?<!\b(?:tab|z)[- ]?)\bindex(?:es)? (?:on|to) \w|\bnot[- ]null (?:constraints?|columns?)\b|\b(?:unique|check) constraints?\b|\bconstraints? (?:on|to) \w|\bdev seed\b|\bseed\w* (?:the )?(?:dev |local )?(?:database|db)\b|\bsample (?:data|rows|records)\b)/i,
        skills: ['kotlin-spring:backend-migrations'],
        why: 'a schema change is a migration that goes forward and stays compatible with the running release.',
      },
      {
        id: 'kotlin-source',
        // Backend context only: a bare "spring" or "controller" is as often an animation or a react-hook-form Controller,
        // a route needs /api or the word endpoint so "delete /tmp" is none, and a service in frontend context is the frontend's.
        pattern:
          /\bspring boot\b|\bspring (?:endpoints?|services?|beans?|controllers?|config(?:uration)?|security|data|context|app(?:lication)?|api|backend|properties|profiles?|transactions?|jobs?|schedul\w*|logging)\b|\b(?:configure|set up|upgrade)\w* spring\b|@(?:Scheduled|Transactional|RestController|Service|Repository|Configuration|Bean|EventListener|ConfigurationProperties)\b|\brest controllers?\b|\b(?:add|new|create|write|build)\w* (?:a |an |the )?(?:\w+ )?controllers? (?:that|which|to|for) (?:list|return|create|update|delete|cancel|expose|handle|serve|accept|fetch|find|get)\w*|\bkotlin\b|\bjooq\b|\bspringdoc\b|\bdetekt\b|\bapplication(?:-\w+)?\.(?:properties|ya?ml)\b|\b(?:get|post|put|patch|delete) \/(?:api\/[\w{}\/-]*|[\w{}\/-]+ endpoints?\b)|\b(?:add|new|create|write|build)\w* (?:a |an |the )?(?:rest |api |http )?endpoint|\b(?:rest|backend|http) (?:api|endpoints?)\b|^(?![\s\S]*(?:\.[jt]sx\b|\breact\b|\bfrontend\b|\bfetch\b|\bhooks?\b|\bbrowser\b))[\s\S]*?\b(?:add|new|create|write|build)\w* (?:a |an |the )?(?:\w+ )?(?:domain )?(?:services?|use[- ]cases?) (?:that|which|to|for)\b|\bdomain (?:model|types?|events?|rules?|logic|services?|aggregates?)\b|\baggregate roots?\b|\brepository (?:ports?|adapters?|interfaces?)\b|\b(?:persistence|inbound|outbound) adapters?\b|\b(?:backend|server)[- ](?:endpoints?|services?|features?|config|code|logic)\b/i,
        // Broad: it matches most backend prompts, so it takes a reminder only after the testing and migration rules and core:tdd.
        broad: true,
        skills: ['kotlin-spring:backend-dev'],
        why: 'source and config follow the playbook’s architecture, OpenAPI and jOOQ rules.',
      },
    ],
    files: [
      {
        id: 'kotlin-test',
        path: /src\/test\/.+\.kt$/,
        skills: ['kotlin-spring:backend-testing'],
        why: 'A backend test is written to the test layers, the test-data rules and the test gotchas.',
      },
      {
        // A migration needs only the migration rules: jOOQ's regeneration after a schema change is among them.
        // The dev profile is general config too, so it needs both this and the migration rules.
        id: 'backend-source',
        path: /src\/main\/(?!resources\/(?:dev\/)?db\/migration\/)/,
        skills: ['kotlin-spring:backend-dev'],
        why: 'Source and resources follow the playbook’s architecture rules.',
      },
      {
        id: 'backend-migration',
        path: /src\/main\/resources\/(?:(?:dev\/)?db\/migration\/|application-dev\.(?:properties|ya?ml)$)/,
        skills: ['kotlin-spring:backend-migrations'],
        why: 'A migration, versioned or the dev seed, changes the schema forward and stays compatible with the running release; the dev profile runs the seed.',
      },
    ],
  },
}

/**
 * The pack's Dockerfile for a JRE of [java], whose training run keeps off [dependencies], the
 * dependency services setup selected for the root. From 25 on, a training run at build time writes the AOT
 * cache (JEP 483, and 514's one-step training) and the entrypoint starts with it, as Spring Boot's
 * Dockerfile reference does; an older JRE starts without one.
 */
function renderDockerfile(java, dependencies) {
  const aot = Number(java) >= 25
  const offline = [...new Set(dependencies.flatMap(({ training }) => training))].map((flag) => ` -D${flag}`).join('')
  const train = aot
    ? "# Train Java's AOT cache at build time: the app starts to its refreshed context and exits, and the cache makes later starts faster.\n" +
      (offline ? '# No dependency service runs at build time, so the training run keeps off them (https://github.com/spring-projects/spring-lifecycle-smoke-tests#training-run-configuration).\n' : '') +
      `RUN java -XX:MaxRAMPercentage=75.0 -XX:AOTCacheOutput=app.aot${offline} -Dspring.context.exit=onRefresh -jar application.jar\n`
    : ''
  return readFileSync(new URL('container/Dockerfile', import.meta.url), 'utf8')
    .replaceAll('{{java}}', java)
    .replace('{{train}}', train)
    .replace('{{aot}}', aot ? '"-XX:AOTCache=app.aot", ' : '')
}

/**
 * The dev config at classpath:/config/application.properties, which Spring Boot loads before the app
 * runs (https://docs.spring.io/spring-boot/reference/features/external-config.html), so its Docker
 * Compose support, which reads its settings that early, starts only the [needs] from the [compose]
 * files when the app runs from the IDE or bootRun (all of a compose file of the project's own, whose
 * services may go by other names, when [needs] is empty)
 * (https://docs.spring.io/spring-boot/reference/features/dev-services.html). The module is
 * development only, so the image ignores these keys.
 */
function devConfig(compose, needs) {
  const lines = [`spring.docker.compose.file=${compose.join(',')}`, ...(needs.length ? [`spring.docker.compose.start.arguments=${needs.map(({ name }) => name).join(',')}`] : [])]
  const content =
    '# Development only: Spring Boot\'s Docker Compose support starts just the dependency services from the\n' +
    "# repo's compose files when the app runs from the IDE or bootRun, and connects the app to them.\n" +
    '# /core:setup writes this file when it is absent, and never rewrites it.\n' +
    `${lines.join('\n')}\n`
  return { path: 'src/main/resources/config/application.properties', content, present: /^spring\.docker\.compose\.file\s*=/m, todo: `add the lines that start the dependency services when the app runs from the IDE or bootRun: ${lines.join(' ')}` }
}

/** The build's file to name in a step by hand, among a root's [files]. */
const buildFile = (files) => BUILD_FILES.find((file) => files.includes(file)) ?? BUILD_FILES[0]

/**
 * The step by hand naming what the monitoring defaults and the IDE run need that no Gradle file in
 * the project ([build], so a catalog or a convention plugin counts) names: the actuator and the Prometheus registry, build info for the info endpoint, and,
 * with dependency services to start, Docker Compose support. Setup never edits a build.
 */
function buildSteps(build, files, needs) {
  const wanted = [
    [/spring-boot-starter-actuator/, 'implementation("org.springframework.boot:spring-boot-starter-actuator")'],
    [/micrometer-registry-prometheus/, 'runtimeOnly("io.micrometer:micrometer-registry-prometheus")'],
    ...(needs.length ? [[/spring-boot-docker-compose/, 'developmentOnly("org.springframework.boot:spring-boot-docker-compose")']] : []),
    // `buildInfo()` or `buildInfo { … }`, such as with the time excluded.
    [/\bbuildInfo\s*[({]/, 'springBoot { buildInfo() }'],
  ]
  const missing = wanted.filter(([marker]) => !marker.test(build)).map(([, line]) => line)
  return missing.length ? [{ path: buildFile(files), todo: `add what the monitoring defaults and the IDE run need: ${missing.join(', ')}.` }] : []
}

/**
 * The suggestion, while no Gradle file in the project ([build]) names DevTools, to add it: a dev
 * convenience, not drift. It restarts the app run from source when a rebuild changes its classpath,
 * and a repackaged jar, so the image, never holds it
 * (https://docs.spring.io/spring-boot/reference/using/devtools.html).
 */
const devtoolsSuggestion = (build, files) =>
  /spring-boot-devtools/.test(build)
    ? []
    : [{ path: buildFile(files), todo: 'add developmentOnly("org.springframework.boot:spring-boot-devtools"), a dev convenience that restarts the app run from source whenever a rebuild changes its classpath; the image never holds it.' }]

/**
 * The step by hand that loads the defaults, on the root's application class, while no main source
 * among [files] names them. A root with no application class yet has nothing to annotate.
 */
function loadSteps(files, read) {
  let app
  for (const file of files.filter((each) => /^src\/main\/.+\.(?:kt|java)$/.test(each))) {
    const text = read(file) ?? ''
    if (text.includes('skrymer-ai-defaults.properties')) return []
    if (!app && /@SpringBootApplication\b/.test(text)) app = file
  }
  if (!app) return []
  return [{ path: app, todo: 'annotate the application class with @PropertySource("classpath:skrymer-ai-defaults.properties") (org.springframework.context.annotation.PropertySource), so the monitoring defaults load below your own config, which overrides any of them.' }]
}

/**
 * The relational dependency a root's [build] text selects, for Flyway to migrate, or undefined. A
 * root on Liquibase has its migrations already; Flyway beside it would run a second set.
 */
const flywayDatabase = (build) => (/\bliquibase\b/i.test(build) ? undefined : DEPENDENCIES.find((need) => need.flyway && need.marker.test(build)))

/** The text of every Gradle file among a root's [files], read with [read]. */
const rootBuild = (read, files) => files.filter((file) => GRADLE_FILES.test(file)).map((file) => read(file) ?? '').join('\n')

/**
 * The dev profile a root whose [build] (the text of its Gradle files) migrates with Flyway runs
 * under locally, as the `environment` the justfile's recipe and the local compose override give
 * it, and which `seeds` its database, or undefined for any other root (ADR 0027).
 */
const devProfile = (build) => (flywayDatabase(build) ? { environment: { SPRING_PROFILES_ACTIVE: 'dev' }, seeds: true } : undefined)

/**
 * Flyway's default ignored patterns plus a missing repeatable migration, so a run without the dev
 * profile, production's or the tests', validates against a database the dev profile seeded
 * (https://documentation.red-gate.com/fd/flyway-ignore-migration-patterns-setting-277579004.html).
 */
const IGNORE_SEED = 'spring.flyway.ignore-migration-patterns=*:future,repeatable:missing'

/** The Spring Modulith version the variants' build steps import the BOM of: Spring Boot's BOM doesn't manage it (https://docs.spring.io/spring-modulith/reference/fundamentals.html). */
const MODULITH_VERSION = '2.2.0'

/** The build line importing Spring Modulith's BOM, which versions its artifacts. */
const MODULITH_BOM = `dependencyManagement { imports { mavenBom("org.springframework.modulith:spring-modulith-bom:${MODULITH_VERSION}") } }`

/**
 * The event-driven variant's dev environment (ADR 0028): the broker from day one, Kafbat UI behind
 * the tools profile to inspect its topics, and Spring Modulith's JDBC event publication registry
 * as the outbox, externalized to Kafka (https://docs.spring.io/spring-modulith/reference/events.html).
 */
const EVENT_DRIVEN_DEV = {
  needs: ['kafka'],
  tools: [
    {
      name: 'kafka-ui',
      title: 'Kafbat UI',
      // The maintained fork of kafka-ui (https://github.com/kafbat/kafka-ui).
      image: 'ghcr.io/kafbat/kafka-ui:v1.5.1',
      aliases: /kafka-ui|kafbat/,
      profile: 'tools',
      port: 8080,
      // Past the app's 8080 and the monitoring ports.
      host: 8090,
      // The broker as containers reach it (https://ui.docs.kafbat.io/configuration/misc-configuration-properties).
      environment: { KAFKA_CLUSTERS_0_NAME: 'local', KAFKA_CLUSTERS_0_BOOTSTRAPSERVERS: 'kafka:19092' },
      after: 'kafka',
      recipe: { name: 'topics', doc: 'Open the topic UI' },
    },
  ],
  defaults: {
    text: `
# The event publication registry is the outbox. A restart republishes what was outstanding: compose
# runs one instance, and Spring Modulith advises against it where several share the registry. A
# completed publication is deleted, so the registry holds only what is still to deliver.
spring.modulith.events.republish-outstanding-events-on-restart=true
spring.modulith.events.completion-mode=delete
`,
    present: /^spring\.modulith\.events\.republish-outstanding-events-on-restart\s*=/m,
    todo: 'add spring.modulith.events.republish-outstanding-events-on-restart=true and spring.modulith.events.completion-mode=delete, so the event publication registry republishes what was outstanding at a restart and holds only what is still to deliver.',
  },
  build: [
    [/spring-boot-starter-kafka|org\.springframework\.kafka/, 'implementation("org.springframework.boot:spring-boot-starter-kafka")'],
    [/spring-modulith-events-kafka/, 'runtimeOnly("org.springframework.modulith:spring-modulith-events-kafka")'],
    [/spring-modulith-bom/, MODULITH_BOM],
  ],
  // The registry's starter for the root's database (https://docs.spring.io/spring-modulith/reference/appendix.html#starters).
  registry: [
    // Not on a database the JDBC registry doesn't support, such as SQLite.
    { database: (need) => need.relational && need.registry !== false, marker: /spring-modulith-(?:starter|events)-jdbc\b/, line: 'implementation("org.springframework.modulith:spring-modulith-starter-jdbc")' },
    { database: (need) => need.name === 'mongodb', marker: /spring-modulith-(?:starter|events)-mongodb\b/, line: 'implementation("org.springframework.modulith:spring-modulith-starter-mongodb")' },
  ],
}

/**
 * What keeps a training run off Spring Modulith's event publication registry, which the root's
 * [build] names: no republishing of outstanding events, which queries it as the context refreshes,
 * and for the JDBC registry, which asks the database its type as it is built, the registry left
 * out (verified on 2.2.0). The exclusion replaces any the app's own config sets, for the training
 * run only.
 */
const registryTraining = (build) =>
  /spring-modulith-(?:starter|events)-(?:jdbc|mongodb|jpa)\b/.test(build)
    ? [
        {
          training: [
            'spring.modulith.events.republish-outstanding-events-on-restart=false',
            ...(/spring-modulith-(?:starter|events)-jdbc\b/.test(build) ? [`spring.autoconfigure.exclude=${JDBC_REGISTRY_CONFIGS.join(',')}`] : []),
          ],
        },
      ]
    : []

/** The auto-configurations that build the JDBC registry, and the publication support that needs it. */
const JDBC_REGISTRY_CONFIGS = ['org.springframework.modulith.events.config.EventPublicationAutoConfiguration', 'org.springframework.modulith.events.jdbc.JdbcEventPublicationAutoConfiguration']

/**
 * The domain-modules variant's dev environment (ADR 0028): Spring Modulith's module docs, from a
 * Documenter test written once the build names Modulith's test starter, which the plan only
 * suggests (https://docs.spring.io/spring-modulith/reference/documentation.html).
 */
const DOMAIN_MODULES_DEV = {
  documents: {
    marker: /spring-modulith-(?:starter-test|docs)\b/,
    lines: ['testImplementation("org.springframework.modulith:spring-modulith-starter-test")', MODULITH_BOM],
  },
}

/**
 * The steps by hand naming what the chosen [variant]'s dev environment needs that no Gradle file in
 * the project ([build]) names, with the registry starter of the database the root's own build
 * ([own]) selects, past one it doesn't support; a root on such a database alone is told the registry
 * doesn't support it, and a root on no database that its outbox needs one.
 */
function variantSteps(variant, build, own, files) {
  const dev = variant?.dev
  if (!dev?.build) return []
  const named = DEPENDENCIES.filter((need) => (need.relational || need.name === 'mongodb') && need.marker.test(own))
  // The first database the root names that the registry supports, past one it doesn't, such as SQLite.
  const registry = named.map((need) => dev.registry.find((each) => each.database(need))).find(Boolean)
  const unsupported = named.find((need) => need.registry === false)
  const missing = [...dev.build, ...(registry ? [[registry.marker, registry.line]] : [])].filter(([marker]) => !marker.test(build)).map(([, line]) => line)
  return [
    ...(missing.length ? [{ path: buildFile(files), todo: `add what the ${variant.name} variant's outbox and broker need: ${missing.join(', ')}. Mark an event to leave the app with @Externalized.` }] : []),
    ...(registry
      ? []
      : unsupported
        ? [{ path: buildFile(files), todo: `Spring Modulith's event publication registry doesn't support ${unsupported.flyway.title}, which this root runs on, so the ${variant.name} variant's outbox has nowhere to keep its publications (https://docs.spring.io/spring-modulith/reference/appendix.html#starters). Choose another variant with /core:architecture, or keep the registry in PostgreSQL, MySQL, MariaDB or MongoDB beside it, then run /core:setup again.` }]
        : [{ path: buildFile(files), todo: `the outbox needs a database: the ${variant.name} variant keeps its event publication registry in PostgreSQL, MySQL, MariaDB or MongoDB. Add one's driver, then run /core:setup again to name its registry starter.` }]),
  ]
}

/**
 * The suggestion, while the root's own build ([own]) names no Spring Modulith test starter, to add it
 * for the module docs a variant [documents]: what no Gradle file in the project ([build]) names, or
 * the starter alone when only another build names it, since that one isn't on this root's test
 * classpath. No drift.
 */
const documentsSuggestion = (documents, build, own, files) => {
  if (!documents || documents.marker.test(own)) return []
  const lines = documents.marker.test(build) ? documents.lines.slice(0, 1) : documents.lines
  const where = documents.marker.test(build) ? " to this root's own build" : ''
  return [{ path: buildFile(files), todo: `add ${lines.join(' and ')}${where}, then run /core:setup again: it writes a test that documents the domain modules with Spring Modulith's Documenter, as C4 diagrams under build/spring-modulith-docs.` }]
}

/**
 * The class `@SpringBootApplication` annotates: the first declared after it, past only whitespace,
 * comments, KDoc, other annotations and modifiers.
 */
const APP_CLASS = /@SpringBootApplication\b(?:\([^)]*\))?(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/|@[\w.]+(?:\([^)]*\))?|\b(?:public|internal|open|final|abstract|data)\b)*\bclass\s+(\w+)/

/** The root's application class among its [files], read with [read], as its `name` and its `pkg`, or null when it has none. */
const appClass = (files, read) => {
  for (const file of files.filter((each) => /^src\/main\/kotlin\/.+\.kt$/.test(each))) {
    const text = read(file) ?? ''
    const found = APP_CLASS.exec(text)
    if (found) return { name: found[1], pkg: packageOf(text) }
  }
  return null
}

/**
 * The Documenter test a variant that [documents] its modules gets, in the package of the root's
 * application class, once one of the root's own Gradle files among [files], read with [read], names
 * Modulith's test starter and none of its test sources already runs a Documenter. None while the root has
 * no application class to document from.
 */
function documenterTest(documents, files, read) {
  // A starter only another root's build names isn't on this root's test classpath.
  if (!documents || !documents.marker.test(rootBuild(read, files))) return []
  if (files.some((file) => TEST_SOURCES.test(file) && /\bDocumenter\b/.test(read(file) ?? ''))) return []
  const app = appClass(files, read)
  if (!app) return []
  const content = readFileSync(new URL('container/ModuleDocumentationTest.kt', import.meta.url), 'utf8')
    .replace('{{package}}', app.pkg ? `package ${kotlinPackage(app.pkg)}\n\n` : '')
    .replaceAll('{{app}}', app.name)
  return [{ path: `src/test/kotlin/${app.pkg ? `${app.pkg.replaceAll('.', '/')}/` : ''}ModuleDocumentationTest.kt`, content }]
}

/** [name]'s test, by its class, wherever it was moved. */
const declares = (name) => new RegExp(`\\bclass\\s+${name}\\b`)

/**
 * The tests holding the coding rules of a root with these [files], each `{ path, content, present }`,
 * `present` matching a test source that has it: the rules' own and, in a desktop app's backend, the
 * one asking every endpoint without a credential, beside the `localCaller` it calls. The rules' own goes
 * in the source set of the [konsist] test the root already has, if any, where Konsist is on the
 * classpath, and `todo` says how that older project starts with it.
 */
function ruleTests(files, konsist) {
  const template = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const [, sources, pkg] = files.map((file) => /^(.*\bsrc\/test\/kotlin)\/(.+)\/localapi\/LocalCaller\.kt$/.exec(file)).find(Boolean) ?? []
  return [
    {
      path: `${/^(?:.*\/)?src\/[^/]+\//.exec(konsist ?? '')?.[0] ?? 'src/test/'}kotlin/CodeRulesTest.kt`,
      content: template('rules/CodeRulesTest.kt'),
      present: declares('CodeRulesTest'),
      todo: 'judges the code this project already has: once it is written, run it, and fix each file it names or list it in its `older` set (`olderUnmarked` for one that only lacks markers), which only shrinks from then on.',
    },
    ...(pkg
      ? [{
          path: `${sources}/${pkg}/localapi/EndpointsNeedACredentialTest.kt`,
          content: templateFile('local-api', 'EndpointsNeedACredentialTest.kt', pkg.replaceAll('/', '.')),
          present: declares('EndpointsNeedACredentialTest'),
        }]
      : []),
  ]
}

/** The defaults' section for a root with a dev profile: the ignored patterns, and why. */
const SEED_DEFAULTS = `
# A run without the dev profile, such as production's or the tests', doesn't see the dev seed, so
# Flyway would refuse a database the dev profile seeded as holding a migration it can't resolve.
# Ignoring a missing repeatable migration lets it start; a deleted repeatable one goes unflagged too.
${IGNORE_SEED}
`

/** Where the dev profile's seed migration lives, under the root: a location only that profile reads. */
const DEV_MIGRATION_DIR = 'src/main/resources/dev/db/migration'

/** The dev profile's config files a root may have, under the root. */
const DEV_PROFILES = ['properties', 'yml', 'yaml'].map((ext) => `src/main/resources/application-dev.${ext}`)

/** The app's own properties files, in the order Spring Boot ranks them: `config/` over the classpath root. */
const APP_PROPERTIES = ['src/main/resources/config/application.properties', 'src/main/resources/application.properties']

/** The app's own YAML files, in the same order. */
const APP_YAML = ['config/application.yml', 'config/application.yaml', 'application.yml', 'application.yaml'].map((file) => `src/main/resources/${file}`)

/**
 * Each database's insert that skips a row already there, on a natural unique key it collides on,
 * never a generated id. MySQL and MariaDB update the key to itself rather than `INSERT IGNORE`,
 * which would turn every other error into a warning too.
 */
const ON_CONFLICT_DO_NOTHING = "INSERT INTO product (sku, name) VALUES ('SAMPLE-1', 'Sample product') ON CONFLICT (sku) DO NOTHING;"
const IDEMPOTENT_INSERT = {
  postgres: ON_CONFLICT_DO_NOTHING,
  mysql: "INSERT INTO product (sku, name) VALUES ('SAMPLE-1', 'Sample product') ON DUPLICATE KEY UPDATE sku = sku;",
  mariadb: "INSERT INTO product (sku, name) VALUES ('SAMPLE-1', 'Sample product') ON DUPLICATE KEY UPDATE sku = sku;",
  // SQLite's upsert (https://www.sqlite.org/lang_upsert.html), rather than INSERT OR IGNORE, which would skip a row failing any other constraint too.
  sqlite: ON_CONFLICT_DO_NOTHING,
  'embedded-postgres': ON_CONFLICT_DO_NOTHING,
}

/** The seed migration setup leaves for [database], with its idempotent insert as the example. */
const devSeed = ({ name }) => `-- Data for local development only, which Flyway applies under the dev profile (\`just\` runs
-- the app so, as does the local compose file): after every versioned migration, and again whenever
-- this file changes. So every statement must be idempotent, safe to run again over the rows it
-- already wrote: insert on a unique key the rows collide on (a natural key, never a generated id)
-- and skip the collision, such as:
--
-- ${IDEMPOTENT_INSERT[name]}
--
-- or guard the insert with WHERE NOT EXISTS (SELECT 1 FROM product WHERE sku = 'SAMPLE-1').
--
-- Schema changes never go here: they are versioned migrations in db/migration.
-- /core:setup writes this file when it is absent, and never rewrites it.
`

/** Whether YAML [text] sets Flyway's locations: a `locations` key nested under a `flyway` block by indentation, or a dotted key, comments aside. */
function yamlSetsLocations(text) {
  let flyway = null
  for (const line of text.split('\n')) {
    if (/^\s*(?:#|$)/.test(line)) continue
    const indent = line.search(/\S/)
    if (flyway !== null && indent <= flyway) flyway = null
    if (/^\s*(?:spring\.)?flyway\.locations\s*:/.test(line)) return true
    if (flyway !== null && /^\s*locations\s*:/.test(line)) return true
    if (/^\s*(?:spring\.)?flyway\s*:\s*$/.test(line)) flyway = indent
  }
  return false
}

/**
 * The dev profile's files for a root on Flyway, read with [read] from its [files]: its config
 * adding the seed location to the locations Flyway already reads (the app's own, `config/`'s over
 * the classpath root's, else the default), and the repeatable seed migration for [database], each
 * while absent. A dev profile of the project's own that doesn't read the seed location, or
 * locations set in YAML, which setup doesn't parse, get a step by hand instead of the config
 * (https://docs.spring.io/spring-boot/how-to/data-initialization.html).
 */
function devProfileFiles(read, files, database) {
  const planned = files.some((file) => file.startsWith(`${DEV_MIGRATION_DIR}/`)) ? {} : { [`${DEV_MIGRATION_DIR}/R__dev_seed.sql`]: devSeed(database) }
  const own = DEV_PROFILES.find((file) => files.includes(file))
  const set = APP_PROPERTIES.map((file) => /^spring\.flyway\.locations\s*[=:]\s*(.+?)\s*$/m.exec(read(file) ?? '')?.[1]).find(Boolean)
  const yaml = APP_YAML.find((file) => yamlSetsLocations(read(file) ?? ''))
  const locations = `${set ?? 'classpath:db/migration'},classpath:dev/db/migration`
  if (own) {
    if ((read(own) ?? '').includes('dev/db/migration')) return { files: planned, hand: [] }
    return { files: planned, hand: [{ path: own, todo: `add the dev seed's location to the dev profile, spring.flyway.locations=${locations}, so the app run under it applies ${DEV_MIGRATION_DIR.replace('src/main/resources/', '')}/R__dev_seed.sql.` }] }
  }
  if (yaml && !set) return { files: planned, hand: [{ path: yaml, todo: 'sets spring.flyway.locations, so setup wrote no dev profile: add src/main/resources/application-dev.properties setting spring.flyway.locations to those locations plus classpath:dev/db/migration.' }] }
  const config =
    '# The dev profile, which `just` and the local compose file run the app under: Flyway also applies\n' +
    '# the seed data in dev/db/migration, after the versioned migrations (skrymer-ai ADR 0027).\n' +
    '# /core:setup writes this file when it is absent, and never rewrites it.\n' +
    `spring.flyway.locations=${locations}\n`
  return { files: { 'src/main/resources/application-dev.properties': config, ...planned }, hand: [] }
}

/** Where setup writes the starter migration test, under the root. */
const MIGRATION_TEST = 'src/test/kotlin/MigrationTest.kt'

/** Where setup writes the test of what MigrationTest can't see: a breaking change, a deleted migration, a seed that can't run twice. */
const COMPATIBILITY_TEST = 'src/test/kotlin/MigrationCompatibilityTest.kt'

/** The compatibility test by its class, wherever it was moved. */
const COMPATIBILITY_CLASS = /\bclass\s+MigrationCompatibilityTest\b/

/**
 * The starter migration test [template] for [database], from the pack's: on a container of the image
 * compose pins, wired by @ServiceConnection, or on the connection the database's own `flyway.test`
 * gives, as one that runs in the app does.
 */
const migrationTest = ({ image, flyway }, template = 'MigrationTest.kt') => {
  const { target, imports, connection } = flyway.test ?? {
    target: `a real ${flyway.title} in a container`,
    imports: ['org.springframework.boot.testcontainers.service.connection.ServiceConnection', 'org.springframework.context.annotation.Bean', flyway.container],
    connection: `        @Bean
        @ServiceConnection
        fun container() = ${flyway.container.split('.').at(-1)}("${image}")`,
  }
  return readFileSync(new URL(`./migrations/${template}`, import.meta.url), 'utf8')
    .replace('{{target}}', target)
    .replace('{{imports}}', imports.map((each) => `import ${each}`).join('\n'))
    .replace('{{connection}}', connection)
    .replaceAll('{{migrations}}', MIGRATION_DIR)
    .replaceAll('{{seeds}}', DEV_MIGRATION_DIR)
}

/** The note setup leaves in a fresh migration directory. */
const MIGRATION_NOTE = `# Database migrations

Flyway applies the migrations in this directory when the app starts, in version order
(https://docs.spring.io/spring-boot/how-to/data-initialization.html).

- A versioned migration is \`V<version>__<description>.sql\`, such as \`V1__create_invoice.sql\` or
  \`V2_1__add_invoice_total.sql\`. A version is never reused.
- Once a migration is on the default branch, some database may have applied it. Never edit,
  rename or delete it: change the schema forward with a new migration at the next version.
  core's migration gate refuses the edit.
- A repeatable migration, \`R__<description>.sql\` (a view, a function), reruns whenever it
  changes, so it is edited in place.

/core:setup writes this note when the directory is absent, and never rewrites it.
`

/**
 * What a root whose build names a relational driver, and not Liquibase, needs for its migrations:
 * the migration directory with its naming note while the directory is absent, and while no Gradle file in the
 * project names them, one step by hand naming the Flyway starter, Flyway's module for the
 * driver's database (Spring Boot needs one beyond in-memory and file databases) and what the
 * migration test runs on: Flyway's test starter, Spring Boot's Testcontainers support and the
 * database's Testcontainers module, which a Testcontainers 1 name counts for. Versions come from
 * Spring Boot's dependency management. Setup never edits a build. Once the build names them all,
 * the starter migration test, unless a test source already names Flyway, and the compatibility test,
 * unless one holds its class. And the dev profile that
 * seeds the database (see `devProfile`), and jOOQ generated from the migrations (see `jooqSteps`).
 */
function migrationScaffold({ read, files, project }) {
  const build = rootBuild(read, files)
  const database = flywayDatabase(build)
  if (!database) return {}
  const { module, testcontainers } = database.flyway
  const named = project.files.filter((file) => GRADLE_FILES.test(file)).map((file) => project.read(file) ?? '').join('\n')
  // A database whose support is in Flyway's core has no module to name, and one whose test opens a file needs no Testcontainers.
  const wanted = [
    // Boot 4's Flyway module counts as well as its starter.
    [/\bspring-boot-(?:starter-)?flyway\b(?!-)/, 'implementation("org.springframework.boot:spring-boot-starter-flyway")'],
    ...(module ? [[new RegExp(`\\b${module}\\b`), `implementation("org.flywaydb:${module}")`]] : []),
    [/\bspring-boot-starter-flyway-test\b/, 'testImplementation("org.springframework.boot:spring-boot-starter-flyway-test")'],
    ...(testcontainers
      ? [
          [/\bspring-boot-testcontainers\b/, 'testImplementation("org.springframework.boot:spring-boot-testcontainers")'],
          // Testcontainers 2's module: the starter test imports its package, which Testcontainers 1 lacks.
          [new RegExp(`\\btestcontainers-${testcontainers}\\b`), `testImplementation("org.testcontainers:testcontainers-${testcontainers}")`],
        ]
      : []),
  ]
  const missing = wanted.filter(([marker]) => !marker.test(named)).map(([, line]) => line)
  // Any test source naming Flyway, in any module under the root, is its migration test, wherever it was moved and however edited.
  const sources = files.filter((file) => TEST_SOURCES.test(file)).map((file) => read(file) ?? '')
  const compatible = sources.some((text) => COMPATIBILITY_CLASS.test(text))
  // One file may hold both, so a source with the compatibility test counts when it declares another test class.
  const tested = sources.some((text) => /\borg\.flywaydb\b/.test(text) && (!COMPATIBILITY_CLASS.test(text) || /\bclass\s+(?!MigrationCompatibilityTest\b)\w+Test\b/.test(text)))
  // A dependency named only elsewhere in the project, such as another root's build, isn't on this root's test classpath.
  const own = /\bflyway[-.]test\b/i.test(build) && (!testcontainers || /\btestcontainers\b/i.test(build))
  const dev = devProfileFiles(read, files, database)
  return {
    files: {
      ...(files.some((file) => file.startsWith(`${MIGRATION_DIR}/`)) ? {} : { [`${MIGRATION_DIR}/README.md`]: MIGRATION_NOTE }),
      ...dev.files,
      // A test that can't compile breaks every other, so it waits for its dependencies.
      ...(missing.length || tested || !own ? {} : { [MIGRATION_TEST]: migrationTest(database) }),
      // Its own file, so a root whose migration test predates it gets it too.
      ...(missing.length || compatible || !own ? {} : { [COMPATIBILITY_TEST]: migrationTest(database, 'MigrationCompatibilityTest.kt') }),
    },
    hand: [
      ...(missing.length
        ? [{ path: buildFile(files), todo: `add what the database migrations and their test need: ${missing.join(', ')}.` }]
        : (tested && compatible) || own
          ? []
          : [{ path: buildFile(files), todo: "add the migration test's dependencies to this root's own build, as testImplementation lines, then run /core:setup again to write the migration tests it lacks." }]),
      ...jooqSteps(build, files, read, database),
      ...dev.hand,
    ],
  }
}

/**
 * The steps by hand for jOOQ in a root on [database], judged on the root's own Gradle files
 * ([build]), as its Testcontainers are, since a sibling's jOOQ isn't on its classpath. The first
 * names what the build lacks: the starter (or Boot 4's module, or a catalog accessor for either)
 * and code generation from the migrations on the compose image, in the package of the root's
 * application class among [files], with detekt off its output (see `jooqParts`; ADR 0030). Any
 * codegen counts, the official plugin's or another, so a project's own choice is no drift. The
 * reference's block is Kotlin DSL, so a Groovy build is told to translate it. The second, for a
 * root generating with the wizard's plugin, is drift in the committed sources: the schema version
 * jOOQ stamps on each generated class behind the newest versioned migration, none generated while
 * migrations exist, or classes generated without the stamp, as jOOQ's own option turning the
 * configuration hash off leaves them.
 */
function jooqSteps(build, files, read, database) {
  const pkg = appClass(files, read)?.pkg || '<app package>'
  const file = buildFile(files)
  const groovy = file === 'build.gradle' ? ' That block is Kotlin DSL: translate it to Groovy for this build.gradle.' : ''
  const wanted = [
    [/\bspring-boot-(?:starter-)?jooq\b(?!-)|\borg\.jooq:jooq\b(?!-)|\blibs\.(?!plugins\.)[\w.]*\bjooq\b(?![\w.]*codegen)/, 'implementation("org.springframework.boot:spring-boot-starter-jooq")'],
    [
      /\bjooqCodegen\b|\bjooq-codegen\b|\bdev\.monosoul\.jooq-docker\b|\bnu\.studer\.jooq\b|\blibs\.plugins\.[\w.]*\bjooq\b/,
      `the ${JOOQ_PLUGIN.id} plugin, whose generateJooqClasses runs the migrations in ${MIGRATION_DIR} on ${database.jooq?.on ?? database.image} and generates ${pkg}.jooq as Kotlin into ${JOOQ_SOURCES}, which is committed and compiled with main, with detekt excluding that directory (kotlin-spring's skills/backend-dev/references/jooq.md has the block)`,
    ],
  ]
  const missing = wanted.filter(([marker]) => !marker.test(build)).map(([, part]) => part)
  return [
    ...(missing.length ? [{ path: file, todo: `add jOOQ, so database code is written against classes generated from the migrations: ${missing.join(', and ')}.${groovy}` }] : []),
    ...(generatesJooq(build) ? jooqDrift(build, files, read) : []),
  ]
}

/**
 * jOOQ's own option turning its configuration hash off, in a build's generator config:
 * `withGeneratedAnnotationConfigurationHash(false)`, `setGeneratedAnnotationConfigurationHash(false)`,
 * `isGeneratedAnnotationConfigurationHash = false` or Groovy's `generatedAnnotationConfigurationHash = false`
 * (https://www.jooq.org/doc/latest/manual/code-generation/codegen-advanced/codegen-config-generate/codegen-generate-annotations/).
 */
const HASH_OFF = /\b(?:(?:with|set|is)G|g)eneratedAnnotationConfigurationHash\s*(?:\(\s*false\s*\)|=\s*false\b)/

/** [build] without its comments, so an option commented out isn't taken as set. */
const uncommented = (build) => build.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/gm, '')

/**
 * The step by hand when the jOOQ sources committed under JOOQ_SOURCES among [files] were generated at
 * another schema version than the newest migration's, or carry no schema version at all. jOOQ writes
 * a schema's version into each class's @Generated annotation only while the configuration hash is on
 * (JavaGenerator.generate(SchemaDefinition) at 3.21.9), so a [build] turning the hash off with jOOQ's
 * option generates every class unstamped, and is told to strip the hash after each run as the
 * reference does instead. Any Kotlin or Java source in the directory counts as generated.
 */
function jooqDrift(build, files, read) {
  const parts = (version) => version.split('.').map(BigInt)
  const newer = (a, b) => {
    const [x, y] = [parts(a), parts(b)]
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0n) !== (y[i] ?? 0n)) return (x[i] ?? 0n) > (y[i] ?? 0n)
    return false
  }
  const newest = files
    .filter((file) => file.startsWith(`${MIGRATION_DIR}/`))
    .map((file) => ({ file, version: MIGRATION_VERSION(file.split('/').at(-1)) }))
    .filter(({ version }) => version)
    .reduce((top, each) => (!top || newer(each.version, top.version) ? each : top), null)
  if (!newest) return []
  const generated = files.filter((file) => file.startsWith(`${JOOQ_SOURCES}/`) && /\.(?:kt|java)$/.test(file))
  const stamped = generated.map((file) => /"schema version:([^"]*)"/.exec(read(file) ?? '')?.[1]).find((version) => version !== undefined)
  const regenerate = `Run ./gradlew generateJooqClasses, then commit what changes in ${JOOQ_SOURCES}.`
  const name = newest.file.split('/').at(-1).replace(/__.*$/, '')
  if (stamped === undefined && generated.length) {
    const option = HASH_OFF.exec(uncommented(build))?.[0]
    const why = option
      ? `the build turns jOOQ's configuration hash off with jOOQ's own option, ${option}, and jOOQ records the schema version only while the hash is on. Drop that option, and strip the hash after each run with the doLast step in kotlin-spring's skills/backend-dev/references/jooq.md instead.`
      : "jOOQ writes the schema version into each class's @Generated annotation only while that annotation and its configuration hash are on and the codegen has a schema version provider, as the wizard's plugin sets from the migrations: keep all three, and strip the hash after each run with the doLast step in kotlin-spring's skills/backend-dev/references/jooq.md, which leaves the schema version in place."
    return [{ path: JOOQ_SOURCES, todo: `holds generated classes with no schema version stamp, so setup can't tell whether they match the migrations, which reach ${name}: ${why} ${regenerate}` }]
  }
  if (stamped === undefined) return [{ path: JOOQ_SOURCES, todo: `holds no generated classes, but the migrations reach ${name}. ${regenerate}` }]
  const same = !newer(stamped, newest.version) && !newer(newest.version, stamped)
  return same ? [] : [{ path: JOOQ_SOURCES, todo: `was generated at schema version ${stamped}, but the migrations reach ${name}. ${regenerate}` }]
}

/**
 * What keeps a training run off a relational database at [url]: no migration or schema init, and
 * Hibernate told its [dialect] rather than asking the database (Spring's lifecycle smoke tests, JPA
 * and Flyway). The URL only lets the pool be built: it connects on first use, which never comes.
 */
const relational = (url, dialect, jdbc) => [
  `spring.datasource.url=${url}`,
  'spring.flyway.enabled=false',
  'spring.liquibase.enabled=false',
  'spring.sql.init.mode=never',
  'spring.jpa.hibernate.ddl-auto=none',
  'spring.jpa.properties.hibernate.boot.allow_jdbc_metadata_access=false',
  `spring.jpa.database-platform=org.hibernate.dialect.${dialect}`,
  `spring.data.jdbc.dialect=${jdbc}`,
]

/** A health check compose runs in the service's container, through its shell. */
const healthcheck = (command, startPeriod = '10s') => ({ test: ['CMD-SHELL', command], interval: '5s', timeout: '5s', retries: 10, start_period: startPeriod })

/**
 * The build's part running the latency tests, tagged `performance`, apart from the fast suite: `test`
 * and pitest's `mutationTest`, once the build has one, leave the tag out, and the check runs
 * `performanceTest` after `test`, never beside it, since the two would slow each other. It passes
 * while no test has the tag.
 */
export const PERFORMANCE_BLOCK = `// Latency tests, tagged "performance", run in a task of their own, so the fast suite and pitest never wait for them:
// test leaves the tag out, performanceTest runs only it, and the check runs both. With -PwithPerformance test keeps
// the tag in, so test --tests can run one latency test by name, as the sign-off's red-proof does.
tasks.test {
\tuseJUnitPlatform {
\t\tif (!providers.gradleProperty("withPerformance").isPresent) excludeTags("performance")
\t}
}

val performanceTest = tasks.register<Test>("performanceTest") {
\tdescription = "Runs the latency tests, tagged performance."
\tgroup = "verification"
\ttestClassesDirs = sourceSets.test.get().output.classesDirs
\tclasspath = sourceSets.test.get().runtimeClasspath
\tuseJUnitPlatform { includeTags("performance") }
\tmustRunAfter(tasks.test)
}

tasks.check {
\tdependsOn(performanceTest)
}

// pitest reruns the covering tests for every mutant, so its task, once the build has one, leaves the tag out too.
tasks.withType<JavaExec>().matching { it.name == "mutationTest" }.configureEach {
\targs("--excludedGroups", "performance")
}
`

/**
 * The test tasks of a build on SQLite: its tests open files of their own under build/test-data, which
 * the test classpath's test-data.properties points the data directory at for every runner, and which
 * each Gradle run starts empty and existing. Each Spring context of a run shares the file, as each
 * shares a container on another database.
 */
const SQLITE_TESTS = `// sqlite-jdbc loads its native library through System.load, which JDK 24 on warns of unless native
// access is granted (JEP 472, https://openjdk.org/jeps/472); the app's code is the unnamed module.
tasks.bootRun {
\tjvmArgs("--enable-native-access=ALL-UNNAMED")
}

// Tests run on SQLite files of their own under build/test-data, never the app's data: emptied before each run.
tasks.withType<Test>().configureEach {
\tjvmArgs("--enable-native-access=ALL-UNNAMED")
\tval testData = layout.buildDirectory.dir("test-data").get().asFile
\tdoFirst {
\t\ttestData.deleteRecursively()
\t\ttestData.mkdirs()
\t}
}
`

/**
 * The starter migration test's connection on SQLite: a file in a temporary folder deleted whole at
 * exit, the write-ahead log's -wal and -shm files with it, keeping the app's other data source
 * settings, with a second pooled connection for Flyway beside the one each test's transaction holds.
 */
const SQLITE_MIGRATION_CONNECTION = `        @Bean
        fun database() = DynamicPropertyRegistrar { registry ->
            val folder = Files.createTempDirectory("migration-test")
            Runtime.getRuntime().addShutdownHook(Thread { folder.toFile().deleteRecursively() })
            registry.add("spring.datasource.url") { "jdbc:sqlite:\${folder.resolve("app.db")}" }
            // Each test holds the app's one connection in its transaction, and Flyway's calls take another.
            registry.add("spring.datasource.hikari.maximum-pool-size") { 2 }
        }`


/**
 * The starter migration test's connection on an embedded PostgreSQL: a database of its own, created
 * on the cluster the tests share, keeping the app's other data source settings.
 */
const EMBEDDED_POSTGRES_MIGRATION_CONNECTION = `        @Bean
        fun database(environment: Environment) = DynamicPropertyRegistrar { registry ->
            val url = environment.getRequiredProperty("spring.datasource.url")
            val database = "migration_test_\${UUID.randomUUID().toString().replace("-", "")}"
            val user = environment.getProperty("spring.datasource.username")
            val password = environment.getProperty("spring.datasource.password")
            DriverManager.getConnection(url, user, password).use {
                it.createStatement().execute("CREATE DATABASE \$database")
            }
            registry.add("spring.datasource.url") { "\${url.substringBeforeLast('/')}/\$database" }
        }`

/**
 * The dependency services. Images are pinned to a release line that takes only patches. A database
 * reports healthy over TCP, so not while its image's init runs a socket-only server. No password
 * is in the base file: the local override holds the dev ones, and production reads its own from the
 * environment. Property names are Spring Boot 4's (`spring.mongodb.*`).
 */
const DEPENDENCIES = [
  {
    // PostgreSQL that the app starts itself, from the binaries its build downloads, as a child process
    // on the loopback address, so it runs in no container: core gives it no service, connection or wait
    // (ADR 0037). It talks through PostgreSQL's driver, so it comes before postgres, and a build naming
    // the binaries is on it rather than on postgres's service. The wizard offers it to the desktop stack (#251).
    name: 'embedded-postgres',
    marker: /\btheseus-rs\/postgresql-binaries\b/,
    relational: true,
    embedded: true,
    initializr: 'postgresql',
    // Its migration test opens a database of its own on the tests' cluster, so it needs no Testcontainers module.
    flyway: { module: 'flyway-database-postgresql', title: 'PostgreSQL', test: { target: 'the PostgreSQL the app ships, in a database of its own', imports: ['java.sql.DriverManager', 'java.util.UUID', 'org.springframework.context.annotation.Bean', 'org.springframework.core.env.Environment', 'org.springframework.test.context.DynamicPropertyRegistrar'], connection: EMBEDDED_POSTGRES_MIGRATION_CONNECTION } },
    // Codegen migrates a throwaway cluster under build/, started from the same binaries.
    jooq: { driver: 'org.postgresql:postgresql', schema: 'public', on: 'a throwaway PostgreSQL cluster under build/, from the binaries the app ships, with no container,', block: (pkg) => embeddedPostgresBuild(pkg) },
    // The cluster's Kotlin, its folder, and the tests' own clusters (see `embeddedPostgresSteps`).
    app: { steps: (paths) => embeddedPostgresSteps(paths) },
  },
  {
    name: 'postgres',
    initializr: 'postgresql',
    limits: { cpus: '1.0', memory: '1g' },
    // The production overlay reads it, for the service and the app alike, from the environment.
    secret: 'POSTGRES_PASSWORD',
    // The JDBC driver only: R2DBC's reads other settings.
    marker: /\borg\.postgresql:postgresql\b/,
    flyway: { module: 'flyway-database-postgresql', testcontainers: 'postgresql', container: 'org.testcontainers.postgresql.PostgreSQLContainer', title: 'PostgreSQL' },
    // The codegen plugin's container and connection default to PostgreSQL's.
    jooq: { driver: 'org.postgresql:postgresql', schema: 'public' },
    aliases: /postgres|postgis|pgvector|timescale/,
    relational: true,
    image: 'postgres:18',
    healthcheck: healthcheck('pg_isready -h 127.0.0.1 -U app -d app'),
    // From 18 on, the image keeps its data under a versioned folder of this path (docker-library/postgres#1259).
    volume: '/var/lib/postgresql',
    environment: { POSTGRES_DB: 'app', POSTGRES_USER: 'app' },
    connection: { SPRING_DATASOURCE_URL: 'jdbc:postgresql://postgres:5432/app', SPRING_DATASOURCE_USERNAME: 'app' },
    local: { port: 5432, environment: { POSTGRES_PASSWORD: 'app' }, connection: { SPRING_DATASOURCE_PASSWORD: 'app' } },
    training: relational('jdbc:postgresql://postgres:5432/app', 'PostgreSQLDialect', 'postgresql'),
  },
  {
    name: 'mysql',
    initializr: 'mysql',
    limits: { cpus: '1.0', memory: '1g' },
    // The production overlay reads it, for the service and the app alike, from the environment.
    secret: 'MYSQL_PASSWORD',
    marker: /\bcom\.mysql:mysql-connector-j\b|\bmysql:mysql-connector-java\b/,
    flyway: { module: 'flyway-mysql', testcontainers: 'mysql', container: 'org.testcontainers.mysql.MySQLContainer', title: 'MySQL' },
    jooq: { driver: 'com.mysql:mysql-connector-j', schema: 'app', jdbc: 'jdbc:mysql', driverClass: 'com.mysql.cj.jdbc.Driver', port: 3306, password: 'jooq', environment: (password) => ({ MYSQL_ROOT_PASSWORD: password, MYSQL_DATABASE: 'app' }) },
    aliases: /mysql|percona/,
    relational: true,
    image: 'mysql:8.4',
    healthcheck: healthcheck('mysqladmin ping -h 127.0.0.1 --silent', '30s'),
    volume: '/var/lib/mysql',
    environment: { MYSQL_DATABASE: 'app', MYSQL_USER: 'app', MYSQL_RANDOM_ROOT_PASSWORD: 'yes' },
    connection: { SPRING_DATASOURCE_URL: 'jdbc:mysql://mysql:3306/app', SPRING_DATASOURCE_USERNAME: 'app' },
    local: { port: 3306, environment: { MYSQL_PASSWORD: 'app' }, connection: { SPRING_DATASOURCE_PASSWORD: 'app' } },
    training: relational('jdbc:mysql://mysql:3306/app', 'MySQLDialect', 'mysql'),
  },
  {
    name: 'mariadb',
    initializr: 'mariadb',
    limits: { cpus: '1.0', memory: '1g' },
    // The production overlay reads it, for the service and the app alike, from the environment.
    secret: 'MARIADB_PASSWORD',
    marker: /\borg\.mariadb\.jdbc\b/,
    // Flyway's MariaDB support is in its MySQL module (https://documentation.red-gate.com/fd/mariadb-277579320.html).
    flyway: { module: 'flyway-mysql', testcontainers: 'mariadb', container: 'org.testcontainers.mariadb.MariaDBContainer', title: 'MariaDB' },
    jooq: { driver: 'org.mariadb.jdbc:mariadb-java-client', schema: 'app', jdbc: 'jdbc:mariadb', driverClass: 'org.mariadb.jdbc.Driver', port: 3306, password: 'jooq', environment: (password) => ({ MARIADB_ROOT_PASSWORD: password, MARIADB_DATABASE: 'app' }) },
    aliases: /mariadb/,
    relational: true,
    image: 'mariadb:11.8',
    healthcheck: healthcheck('healthcheck.sh --connect --innodb_initialized', '30s'),
    volume: '/var/lib/mysql',
    environment: { MARIADB_DATABASE: 'app', MARIADB_USER: 'app', MARIADB_RANDOM_ROOT_PASSWORD: 'yes' },
    connection: { SPRING_DATASOURCE_URL: 'jdbc:mariadb://mariadb:3306/app', SPRING_DATASOURCE_USERNAME: 'app' },
    local: { port: 3306, environment: { MARIADB_PASSWORD: 'app' }, connection: { SPRING_DATASOURCE_PASSWORD: 'app' } },
    training: relational('jdbc:mariadb://mariadb:3306/app', 'MariaDBDialect', 'mariadb'),
  },
  {
    // A file the app opens, so it runs in no container: core gives it no service, connection or wait.
    // The wizard never offers it; the desktop stack fixes it (#247).
    name: 'sqlite',
    marker: /\borg\.xerial:sqlite-jdbc\b/,
    relational: true,
    embedded: true,
    initializr: 'sqlite',
    // Spring Modulith's JDBC event publication registry doesn't support it (https://docs.spring.io/spring-modulith/reference/appendix.html#starters).
    registry: false,
    // Flyway's SQLite support is in flyway-core, which its starter brings, so it needs no module of its
    // own; and its migration test opens a temporary file, so it needs no Testcontainers module.
    flyway: { title: 'SQLite', test: { target: 'a real SQLite file of its own', imports: ['org.springframework.context.annotation.Bean', 'org.springframework.test.context.DynamicPropertyRegistrar'], connection: SQLITE_MIGRATION_CONNECTION } },
    // Codegen loads Flyway from its own classpath, so names the core there; it migrates a file under build/.
    jooq: { driver: 'org.xerial:sqlite-jdbc', flyway: 'flyway-core', on: 'a throwaway SQLite file under build/, with no container,', block: (pkg) => sqliteJooqBlock(pkg) },
    // The data file, its folder, and the tests' own files (see `sqliteSteps`).
    app: { steps: (paths) => sqliteSteps(paths), tests: SQLITE_TESTS },
  },
  {
    name: 'mongodb',
    limits: { cpus: '1.0', memory: '1g' },
    // The production overlay reads it, for the service and the app alike, from the environment.
    secret: 'MONGO_INITDB_ROOT_PASSWORD',
    marker: /\bspring-boot-starter-data-mongodb\b|\bspring-data-mongodb\b/,
    aliases: /mongo/,
    image: 'mongo:8.0',
    // Through the service's own name, since the image's init server listens on the loopback only.
    healthcheck: healthcheck("mongosh --host mongodb --quiet --eval 'db.adminCommand({ ping: 1 }).ok'"),
    volume: '/data/db',
    environment: { MONGO_INITDB_ROOT_USERNAME: 'app' },
    connection: { SPRING_MONGODB_HOST: 'mongodb', SPRING_MONGODB_PORT: '27017', SPRING_MONGODB_DATABASE: 'app', SPRING_MONGODB_USERNAME: 'app', SPRING_MONGODB_AUTHENTICATION_DATABASE: 'admin' },
    local: { port: 27017, environment: { MONGO_INITDB_ROOT_PASSWORD: 'app' }, connection: { SPRING_MONGODB_PASSWORD: 'app' } },
    training: ['spring.data.mongodb.auto-index-creation=false'],
  },
  {
    name: 'kafka',
    limits: { cpus: '1.0', memory: '1g' },
    marker: /\borg\.springframework\.kafka\b|\bspring-boot-starter-kafka\b/,
    aliases: /kafka|redpanda/,
    image: 'apache/kafka:4.4.0',
    healthcheck: healthcheck('/opt/kafka/bin/kafka-broker-api-versions.sh --bootstrap-server localhost:9092 > /dev/null 2>&1', '30s'),
    volume: '/var/lib/kafka/data',
    // One KRaft node as broker and controller, with no ZooKeeper. Containers reach it at kafka:19092,
    // and the host at localhost:9092, the client default, which only the local override publishes:
    // Spring Boot's Docker Compose support has no Kafka connection, so the IDE run needs no setting.
    environment: {
      CLUSTER_ID: 'skrymer-ai-local-kraft',
      KAFKA_NODE_ID: '1',
      KAFKA_PROCESS_ROLES: 'broker,controller',
      KAFKA_LISTENERS: 'PLAINTEXT://:19092,CONTROLLER://:9093,HOST://:9092',
      KAFKA_ADVERTISED_LISTENERS: 'PLAINTEXT://kafka:19092,HOST://localhost:9092',
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'PLAINTEXT:PLAINTEXT,CONTROLLER:PLAINTEXT,HOST:PLAINTEXT',
      KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
      KAFKA_INTER_BROKER_LISTENER_NAME: 'PLAINTEXT',
      KAFKA_CONTROLLER_QUORUM_VOTERS: '1@localhost:9093',
      KAFKA_LOG_DIRS: '/var/lib/kafka/data',
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1',
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0',
      // The broker's heap, which defaults to 1g, left room inside the production overlay's 1g limit.
      KAFKA_HEAP_OPTS: '-Xmx512m -Xms512m',
    },
    connection: { SPRING_KAFKA_BOOTSTRAP_SERVERS: 'kafka:19092' },
    local: { port: 9092, environment: {}, connection: {} },
    // KafkaAdmin creates declared topics before the context exits, and would wait on a broker that isn't there.
    training: ['spring.kafka.admin.auto-create=false'],
  },
  {
    name: 'redis',
    limits: { cpus: '0.5', memory: '256m' },
    // In production it evicts the least recently used keys below its limit, rather than being killed at it.
    prod: { command: ['redis-server', '--maxmemory', '200mb', '--maxmemory-policy', 'allkeys-lru'] },
    marker: /\bspring-boot-starter-data-redis\b|\bspring-data-redis\b/,
    aliases: /redis|valkey|dragonfly|keydb/,
    image: 'redis:8.10',
    healthcheck: healthcheck('redis-cli ping | grep -q PONG'),
    volume: '/data',
    environment: {},
    connection: { SPRING_DATA_REDIS_HOST: 'redis', SPRING_DATA_REDIS_PORT: '6379' },
    local: { port: 6379, environment: {}, connection: {} },
    training: ['spring.data.redis.lettuce.pool.enabled=false', 'spring.data.redis.jedis.pool.enabled=false'],
  },
]

/** The Java version a root runs when its Gradle build gives its toolchain none. */
const DEFAULT_JAVA = '21'

/** The Java version a root's Gradle build gives its toolchain, as text, and the build file giving it, or null. */
function javaToolchain(read) {
  const file = BUILD_FILES.find((name) => read(name) !== null)
  const version = file && /jvmToolchain\(\s*(\d+)|JavaLanguageVersion\.of\(\s*(\d+)|JavaVersion\.VERSION_(\d+)/.exec(read(file))?.slice(1).find(Boolean)
  return version ? { file, version } : null
}

/** The Java version a root's Gradle build gives its toolchain, as text, else the default. */
const javaVersion = (read) => javaToolchain(read)?.version ?? DEFAULT_JAVA

/**
 * The pitest target globs for scoped Kotlin [files], read with [read]. A file's declarations
 * don't follow its name, so they are read out of the text: each top-level type as itself plus
 * `$*` for its nested types (a bare `Foo*` would drag in every sibling it prefixes), and the
 * `…Kt` facade Kotlin emits for the file's top-level functions. Naming a facade that doesn't
 * exist is harmless.
 */
function pitestTargets(files, read) {
  const targets = files.flatMap((file) => {
    const text = read(file)
    const pkg = packageOf(text)
    const types = [...text.matchAll(/^(?:(?:[a-z]+|@[\w.:]+(?:\([^)\n]*\))?)\s+)*(?:class|object|interface)\s+(\w+)/gm)].map((match) => match[1])
    const facade = `${file.split('/').at(-1).replace(/\.kt$/, '')}Kt`
    return [...types.flatMap((type) => [qualify(pkg, type), qualify(pkg, `${type}$*`)]), qualify(pkg, facade)]
  })
  return [...new Set(targets)].sort()
}

/** pitest's statuses for a mutant that never ran against the tests, each with what became of it. pitest calls them detected (its DetectionStatus). */
const NEVER_RAN = { RUN_ERROR: 'crashed', NON_VIABLE: 'failed to compile' }

/** Every mutant in a pitest `mutations.xml` [xml]: its status, whether pitest calls it detected, and the XML that describes it. */
const pitestMutants = (xml) =>
  [...xml.matchAll(/<mutation\b([^>]*)>([\s\S]*?)<\/mutation>/g)].map(([, attributes, body]) => ({ status: /\bstatus=['"](\w+)['"]/.exec(attributes)[1], detected: !/\bdetected=['"]false['"]/.test(attributes), body }))

const field = (body, tag) => decode(new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(body)?.[1] ?? '')

/** The scoped file among [files] whose package declares the class of the mutant [body] describes, else its package path. */
function pitestFile(body, files, read) {
  const sourceFile = field(body, 'sourceFile')
  const pkg = field(body, 'mutatedClass').split('.').slice(0, -1).join('.')
  return files.find((candidate) => candidate.split('/').at(-1) === sourceFile && packageOf(read(candidate)) === pkg) ?? [...pkg.split('.').filter(Boolean), sourceFile].join('/')
}

/** Every mutant in a pitest `mutations.xml` [xml] that no test detected (SURVIVED or NO_COVERAGE), keyed to its file. */
function pitestSurvivors(xml, files, read) {
  return pitestMutants(xml)
    .filter(({ detected }) => !detected)
    .map(({ status, body }) => {
      const file = pitestFile(body, files, read)
      const line = Number(field(body, 'lineNumber'))
      const end = files.includes(file) ? callEnd(read(file), line) : line
      return {
        file,
        line,
        ...(end > line && { end }),
        mutator: field(body, 'mutator').split('.').at(-1).replace('Mutator', ''),
        replacement: field(body, 'description'),
        status,
      }
    })
}

/** The line on which the brackets that [line] of [text] opens are closed, as pitest reports a call over several lines by its first alone; [line] itself when they aren't within 30, as a bracket in a string isn't. */
function callEnd(text, line) {
  let open = 0
  for (const [at, each] of text.split('\n').slice(line - 1, line + 29).entries()) {
    open += (each.match(/[([]/g)?.length ?? 0) - (each.match(/[)\]]/g)?.length ?? 0)
    if (open <= 0) return line + at
  }
  return line
}

/** The package a Kotlin source [text] declares, its segments bare of the backticks a keyword among them is escaped in, or ''. */
const packageOf = (text) => /^package\s+((?:\w+|`[^`\n]+`)(?:\.(?:\w+|`[^`\n]+`))*)/m.exec(text)?.[1].replaceAll('`', '') ?? ''

/** Kotlin's hard keywords, which a package segment can be only in backticks (https://kotlinlang.org/docs/keyword-reference.html#hard-keywords). */
const KOTLIN_KEYWORDS = new Set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while'.split(' '))

/** The package [pkg] as a Kotlin `package` line writes it, each hard keyword among its segments in backticks. */
const kotlinPackage = (pkg) => pkg.split('.').map((segment) => (KOTLIN_KEYWORDS.has(segment) ? `\`${segment}\`` : segment)).join('.')
const qualify = (pkg, name) => (pkg ? `${pkg}.${name}` : name)
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const decode = (text) => text.replace(/&(lt|gt|amp|quot|apos);/g, (_, name) => ENTITIES[name])

/** The detekt the wizard adds, and the Kotlin it was compiled with, which its own classpath must keep. */
const DETEKT = { version: '2.0.0-alpha.7', kotlin: '2.4.10' }


/** The Initializr dependencies every backend gets, besides its database's. */
export const INITIALIZR_DEPENDENCIES = ['web', 'actuator', 'prometheus', 'docker-compose', 'devtools', 'flyway', 'jooq', 'testcontainers']

/** The Initializr dependencies that run the database in a container, which a backend on an embedded database goes without. */
const CONTAINER_DEPENDENCIES = ['docker-compose', 'testcontainers']

/** Whether [database], by name, runs inside the app, as SQLite does, with no container. */
const embedded = (database) => Boolean(dependencyOf(database)?.embedded)

/** The dependency entry of [database], by name. */
const dependencyOf = (database) => DEPENDENCIES.find(({ name }) => name === database)

/** Where the download sits while it is unpacked. */
const DOWNLOAD = '.skrymer-initializr.tgz'

/** The words Java reserves, and its literals, none of which can name a package. */
const JAVA_KEYWORDS = new Set(
  ('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if ' +
    'implements import instanceof int interface long native new package private protected public return short static strictfp super switch ' +
    'synchronized this throw throws transient try void volatile while _ true false null').split(' '),
)

/**
 * A segment of a groupId, or an app name, made a Java package segment: its dashes dropped (my-shop
 * reads as myshop, where Initializr's own guess would make it my_shop), a leading digit after a _,
 * and a keyword before one, as the JLS names packages
 * (https://docs.oracle.com/javase/specs/jls/se25/html/jls-6.html#jls-6.1).
 */
const packageSegment = (word) => {
  const segment = word.replaceAll('-', '').replace(/^(\d)/, '_$1')
  return JAVA_KEYWORDS.has(segment) ? `${segment}_` : segment
}

/** The package of the app [name] in [group]: each of the group's segments, then the name's, made a package segment. */
const appPackage = (name, group) => [...group.split('.'), name].map(packageSegment).join('.')

/**
 * Why [group] won't do as the project's groupId, or nothing: Maven takes letters, digits, _, - and
 * dots (isValidIdCharacter in Maven's DefaultModelValidator), and its naming guide and Central ask for
 * lowercase segments of a reversed domain, dashes and all
 * (https://maven.apache.org/guides/mini/guide-naming-conventions.html,
 * https://central.sonatype.org/publish/requirements/coordinates/). Each segment needs a letter, digit
 * or _ to leave a package segment once its dashes go.
 */
function groupProblem(group) {
  if (group === '') return 'give at least one segment, such as com.example'
  if (/[A-Z]/.test(group)) return 'a groupId is lowercase, by convention'
  for (const segment of group.split('.')) {
    if (segment === '') return 'a segment between its dots is empty'
    if (!/^[a-z0-9_-]*[a-z0-9_][a-z0-9_-]*$/.test(segment)) return `"${segment}" isn't a groupId segment: use lowercase letters, digits, _ and -, with at least one letter, digit or _`
  }
  return undefined
}

/** The Initializr request for the app [name] in [group] on [database], with Spring Security when it serves a [localApi]. */
export function initializrUrl(name, database, group, { localApi } = {}) {
  const query = new URLSearchParams({
    type: 'gradle-project-kotlin',
    language: 'kotlin',
    javaVersion: String(CREATED_JAVA),
    groupId: group,
    artifactId: name,
    name,
    packageName: appPackage(name, group),
    // A fixed class name, so the edits below know its file.
    applicationName: 'Application',
    dependencies: [
      ...INITIALIZR_DEPENDENCIES.filter((id) => !embedded(database) || !CONTAINER_DEPENDENCIES.includes(id)),
      dependencyOf(database).initializr,
      ...(localApi ? ['security'] : []),
    ].join(','),
  })
  return `https://start.spring.io/starter.tgz?${query}`
}

/**
 * The steps that build the backend [name] in [group] on [database] in an empty root, its
 * application.properties given the [properties] a stack using it sets, such as a desktop shell's
 * port and loopback address, and the guarded [localApi] a desktop shell asks for (see `localApiSteps`),
 * with the example's REST endpoint every backend starts from, and MCP beside it when its `mcp` is set (see `mcpSteps`).
 */
function createSteps({ name, database, group, properties = {}, localApi }, { withPart } = {}) {
  if (localApi && !embedded(database)) throw new Error(`a local API is a desktop app's, on a database it runs itself, not ${database}`)
  const source = (dir, file) => `src/${dir}/kotlin/${appPackage(name, group).replaceAll('.', '/')}/${file}`
  return [
    { name: 'Generate the app with Spring Initializr', run: ['curl', '--fail', '--silent', '--show-error', '--location', '--output', DOWNLOAD, initializrUrl(name, database, group, { localApi })] },
    // GNU tar warns of each libarchive header keyword it skips; the warnings show only when the unpacking fails.
    { name: 'Unpack it', run: ['sh', '-c', 'tar -xzf "$0" 2>/dev/null || tar -xzf "$0"', DOWNLOAD] },
    // Setup writes the compose files for the whole stack, which it does only while the project has none of its own.
    { name: 'Remove the download, and Initializr’s compose file for setup’s', run: ['rm', '-f', DOWNLOAD, 'compose.yaml', 'HELP.md'] },
    { name: 'Add detekt, Konsist, jOOQ’s code generation and build info to the build', edit: 'build.gradle.kts', change: (text) => withWorkflowBuild(text, { database, pkg: appPackage(name, group) }) },
    { name: 'Give the Gradle daemon the memory its builds take: gradle.properties', write: 'gradle.properties', content: () => GRADLE_PROPERTIES },
    { name: 'Load the monitoring defaults, and pass main’s arguments on', edit: source('main', 'Application.kt'), change: withDefaults },
    { name: 'Say what the context test checks', edit: source('test', 'ApplicationTests.kt'), change: withContextComment },
    ...(dependencyOf(database).app
      ? dependencyOf(database).app.steps({ source, pkg: appPackage(name, group) })
      : [{ name: 'Pin the test database’s image to compose’s', edit: source('test', 'TestcontainersConfiguration.kt'), change: (text) => withPinnedImage(text, database) }]),
    ...(localApi ? localApiSteps({ source, pkg: appPackage(name, group), localApi, postgres: database === 'embedded-postgres', withPart }) : []),
    ...(localApi ? backupSteps({ source, pkg: appPackage(name, group), database }) : []),
    ...greetingSteps({ source, pkg: appPackage(name, group), database, localApi }),
    ...(localApi?.mcp ? mcpSteps({ source, pkg: appPackage(name, group) }) : []),
    ...openApiCreateSteps({ source, pkg: appPackage(name, group), database, localApi }),
    ...(Object.keys(properties).length ? [{ name: 'Set the properties the stack using the backend gives', edit: 'src/main/resources/application.properties', change: (text) => withProperties(text, properties) }] : []),
    // The first Gradle run downloads Gradle and the build's plugins; here it is a step of its own, not hidden in the commit's hook.
    // It generates jOOQ's sources once, so the first commit holds what the migrations generate: nothing while there are none.
    { name: 'Download Gradle and generate jOOQ’s classes from the migrations', run: ['./gradlew', '--quiet', 'generateJooqClasses'] },
    { name: 'Run detekt once', run: ['./gradlew', '--quiet', 'detekt'] },
  ]
}

/** Initializr's build.gradle.kts's `dependencies` block, up to its closing brace, which steps add lines to the end of. */
const DEPENDENCIES_BLOCK = /^dependencies \{\n[^]*?(?=^\}$)/m

/** Throws naming [file] when [pattern] isn't in [text], since Initializr's template changed. */
function expect(text, pattern, file) {
  if (!pattern.test(text)) throw new Error(`${file} has no ${pattern}; Initializr's template changed`)
}

/**
 * [text], Initializr's build.gradle.kts, with detekt's plugin, Konsist for the architecture test,
 * jOOQ's code generation from the migrations on [database] (see `jooqParts`), in [pkg]'s `jooq`
 * package, build info for the info endpoint (without the build time, which would rerun every test task), and detekt kept on the Kotlin it was compiled with: Spring's
 * dependency management aligns every Kotlin artifact to the build's, and detekt then refuses to run
 * (https://detekt.dev/docs/gettingstarted/gradle#dependencies).
 */
export function withWorkflowBuild(text, { database, pkg }) {
  const plugin = /^(\s*)id\("io\.spring\.dependency-management"\).*$/m
  // Konsist joins the test dependencies: after Testcontainers, or Flyway's test starter on a database with none.
  const tests = embedded(database)
    ? /^(\s*)testImplementation\("org\.springframework\.boot:spring-boot-starter-flyway-test"\)$/m
    : /^(\s*)testImplementation\("org\.springframework\.boot:spring-boot-testcontainers"\)$/m
  for (const pattern of [plugin, tests, DEPENDENCIES_BLOCK]) expect(text, pattern, 'build.gradle.kts')
  const jooq = jooqParts({ database, pkg })
  return `${jooq.imports ? `${jooq.imports}\n\n` : ''}${text
    .replace(plugin, (line, indent) => `${line}\n${indent}id("dev.detekt") version "${DETEKT.version}"\n${indent}${jooq.plugin}`)
    .replace(tests, (line, indent) => `${line}\n${indent}testImplementation("com.lemonappdev:konsist:${KONSIST_VERSION}")`)
    .replace(DEPENDENCIES_BLOCK, (block) => `${block}${jooq.dependencies.map((line) => `\t${line}\n`).join('')}`)
    .trimEnd()}

// Without the time, build-info.properties changes only with the version, so an unchanged build stays up to date.
springBoot {
\tbuildInfo {
\t\texcludes.set(setOf("time"))
\t}
}

// Spring's dependency management aligns every Kotlin artifact to the build's; detekt runs only on the one it was compiled with.
configurations.matching { it.name == "detekt" }.all {
\tresolutionStrategy.eachDependency {
\t\tif (requested.group == "org.jetbrains.kotlin") useVersion("${DETEKT.kotlin}")
\t}
}

${jooq.block}${dependencyOf(database).app?.tests ? `\n${dependencyOf(database).app.tests}` : ''}
${PERFORMANCE_BLOCK}`
}

/** [text], Initializr's application.properties, with each of [properties], by key, on a line of its own after it. */
export const withProperties = (text, properties) => `${text.trimEnd()}\n${Object.entries(properties).map(([key, value]) => `${key}=${value}`).join('\n')}\n`

/** [text], Initializr's application.properties, keeping the app's data in one SQLite file in the data directory, through one pooled connection (see the template's comments). */
export const withSqliteDataSource = (text) => `${text.trimEnd()}\n${readFileSync(new URL('sqlite/application.properties', import.meta.url), 'utf8')}`

/** The template [file] in the pack's [dir], for an app in [pkg]: its `{{package}}` the app's package, as Kotlin names it. */
const templateFile = (dir, file, pkg) => readFileSync(new URL(`${dir}/${file}`, import.meta.url), 'utf8').replaceAll('{{package}}', kotlinPackage(pkg))

/** The class in [pkg] that makes the SQLite file's folder as the environment is ready, before any data source connects. */
const sqliteDataDirectory = (pkg) => templateFile('sqlite', 'SqliteDataDirectory.kt', pkg)

/**
 * The steps that keep an app in [pkg] on one SQLite file, with [source] the path of a file in the
 * app's package: the data source, the class making the file's folder, which Spring Boot runs from
 * spring.factories for every context, slices too, the test classpath's data directory, and git
 * ignoring the file bootRun writes.
 */
const sqliteSteps = ({ source, pkg }) => [
  { name: 'Keep the data in one SQLite file in the data directory', edit: 'src/main/resources/application.properties', change: withSqliteDataSource },
  { name: 'Make the data directory when it is missing', write: source('main', 'SqliteDataDirectory.kt'), content: () => sqliteDataDirectory(pkg) },
  { name: 'Run it as the environment is ready', write: 'src/main/resources/META-INF/spring.factories', content: () => `org.springframework.boot.EnvironmentPostProcessor=${pkg}.SqliteDataDirectory\n` },
  { name: 'Point the tests at a data directory of their own', write: 'src/test/resources/test-data.properties', content: () => readFileSync(new URL('sqlite/test-data.properties', import.meta.url), 'utf8') },
  { name: 'Keep the data bootRun writes out of git', edit: '.gitignore', change: (text) => `${text.trimEnd()}\n\n### The SQLite file bootRun writes ###\n/data/\n` },
]

/**
 * The local API template [file], for an app in [pkg], with the dev profile's [devToken],
 * [devShellToken] and [devOrigin] where it names them.
 */
const localApiFile = (file, pkg, { devToken = '', devShellToken = '', devOrigin = '' } = {}) =>
  templateFile('local-api', file, pkg)
    .replaceAll('{{devToken}}', devToken)
    .replaceAll('{{devShellToken}}', devShellToken)
    .replaceAll('{{devOrigin}}', devOrigin)

/** The local API's Kotlin, in the app's `localapi` package, which no architecture's layer names. */
const LOCAL_API_SOURCES = ['LocalApiProperties.kt', 'LocalRequestFilter.kt', 'Caller.kt', 'LocalCredentials.kt', 'LocalApiSecurity.kt', 'ApiKeys.kt', 'ApiKeyController.kt']

/** Its tests, and the helper every endpoint's test sends its requests through, in the same package. */
const LOCAL_API_TESTS = ['LocalCaller.kt', 'LocalApiSecurityTest.kt', 'LocalApiEnvironmentTest.kt']

/** MCP's guards' and sessions' tests, and the client every tool's test connects through, beside the local API's tests: written with the MCP server, so it goes as one. */
const MCP_TESTS = ['LocalMcpClient.kt', 'McpEndpointGuardsTest.kt', 'McpSessionsTest.kt', 'OpenSessionsTest.kt']

/** The test classpath's file of the local API's tokens, imported beside the tests' data directory. */
const TEST_TOKENS = 'test-local-api.properties'

/**
 * Why application.properties imports the local API's test file: its tokens, and the free port that
 * outranks the fixed one only as an import, and only this file's (`config/` and profile files win).
 */
const TEST_TOKENS_COMMENT = `# ${TEST_TOKENS}, only on the test classpath too, gives the tests the local API's tokens and a free
# port: imported, it outranks the fixed server.port here, though not classpath:/config/ or a profile's file.`

/**
 * [text], application.properties, with the local API's tokens file imported beside the tests' data
 * directory, both optional, so only the test classpath brings them.
 */
const withTestTokens = (text) => {
  const imports = /^spring\.config\.import=(.*)$/m
  return imports.test(text)
    ? text.replace(imports, (_line, list) => `${TEST_TOKENS_COMMENT}\nspring.config.import=${list},optional:classpath:${TEST_TOKENS}`)
    : `${text.trimEnd()}\n${TEST_TOKENS_COMMENT}\nspring.config.import=optional:classpath:${TEST_TOKENS}\n`
}

/**
 * The build's bootJar leaving out the dev profile's files, its config wherever it sits and its seed
 * migrations, so the jar a desktop app ships can't run with the dev tokens whatever profile is
 * active (bootRun, which `just up` runs, reads the resources folder, not the jar).
 */
const BOOT_JAR_WITHOUT_DEV = `
// The jar the desktop app ships has no dev profile: its fixed tokens stay in dev (skrymer-ai ADR 0034).
tasks.bootJar {
\texclude("**/application-dev.*", "dev/db/migration/**")
}
`

/**
 * The steps that guard an app in [pkg] as a desktop shell's local API (ADR 0034), with [source]
 * the path of a file in the app's package: the Host and Origin checks, the UI's token and the API
 * key, every path behind them, with their tests and the tests' tokens; the key's table, migrated
 * before jOOQ generates its classes; the tokens from the environment; the dev profile's fixed
 * [localApi] tokens and the dev server's origin, in a config file of its own beside the one setup
 * writes; and a jar without the dev profile.
 */
const localApiSteps = ({ source, pkg, localApi, postgres, withPart }) => [
  // Its tests' PostgreSQL parts are kept when the app runs an embedded one ([postgres]).
  ...LOCAL_API_SOURCES.map((file) => ({ name: `Guard the local API: ${file}`, write: source('main', `localapi/${file}`), content: () => localApiFile(file, pkg) })),
  ...LOCAL_API_TESTS.map((file) => ({ name: `Test the local API: ${file}`, write: source('test', `localapi/${file}`), content: () => withPart(localApiFile(file, pkg), 'postgres', postgres) })),
  { name: 'Give the tests the local API’s tokens', write: `src/test/resources/${TEST_TOKENS}`, content: () => localApiFile(TEST_TOKENS, pkg) },
  { name: 'Leave the dev profile out of the jar', edit: 'build.gradle.kts', change: (text) => `${text.trimEnd()}\n${BOOT_JAR_WITHOUT_DEV}` },
  { name: 'Keep the API key’s hash in a table of its own', write: `${MIGRATION_DIR}/V1__api_key.sql`, content: () => localApiFile('V1__api_key.sql', pkg) },
  { name: 'Take the tokens from the environment alone, and show health without details', edit: 'src/main/resources/application.properties', change: (text) => `${withTestTokens(text).trimEnd()}\n${localApiFile('application.properties', pkg)}` },
  { name: 'Give the dev profile the dev tokens and the dev server’s origin', write: 'src/main/resources/config/application-dev.properties', content: () => localApiFile('application-dev.properties', pkg, localApi) },
]

/** The backup and restore template [file], for an app in [pkg]. */
const backupFile = (file, pkg) => templateFile('backup', file, pkg)

/** Backup and restore's Kotlin, in the app's `backup` package, which no architecture's layer names: what either database's has. */
const BACKUP_SOURCES = ['Backups.kt', 'BackupController.kt', 'BackupProperties.kt', 'DataRestored.kt', 'StagedMigration.kt']

/** What SQLite's backup and restore has besides, through its online backup API, and its tests. */
const SQLITE_BACKUP_SOURCES = ['SqliteBackups.kt', 'DatabaseFile.kt', 'UntrustedSqlite.kt', 'UploadChecks.kt']
const SQLITE_BACKUP_TESTS = ['BackupRestoreTest.kt', 'DatabaseFileTest.kt']

/** What an embedded PostgreSQL's has besides, through pg_dump and pg_restore, and its test. */
const POSTGRES_BACKUP_SOURCES = ['PostgresBackups.kt', 'ArchiveChecks.kt']
const POSTGRES_BACKUP_TESTS = ['PostgresBackupRestoreTest.kt']

/** [text], build.gradle.kts, with sqlite-jdbc on the compile classpath, where its backup API's classes are, not on the runtime's alone. */
function withSqliteCompiled(text) {
  const runtime = /^(\s*)runtimeOnly\("org\.xerial:sqlite-jdbc"\)$/m
  expect(text, runtime, 'build.gradle.kts')
  return text.replace(runtime, (_line, indent) => `${indent}// Backup and restore call sqlite-jdbc's online backup API, so its classes are compiled against (skrymer-ai ADR 0035).\n${indent}implementation("org.xerial:sqlite-jdbc")`)
}

/**
 * The steps that back up and restore an app in [pkg] through the shell's local API, with [source]
 * the path of a file in the app's package: the service its [database] needs, SQLite's online backup
 * API (ADR 0035) or an embedded PostgreSQL's pg_dump and pg_restore (ADR 0039), its endpoint, their
 * tests and the migration their newer app has beyond the app's own; with sqlite-jdbc compiled
 * against, or the pool let suspend while a restore swaps the database. They ship with the local API
 * alone, whose shell token is all that reaches them: a restore replaces all the data.
 */
const backupSteps = ({ source, pkg, database }) => {
  const postgres = database === 'embedded-postgres'
  const sources = [...BACKUP_SOURCES, ...(postgres ? POSTGRES_BACKUP_SOURCES : SQLITE_BACKUP_SOURCES)]
  return [
    ...sources.map((file) => ({ name: `Back up and restore the data: ${file}`, write: source('main', `backup/${file}`), content: () => backupFile(file, pkg) })),
    ...(postgres ? POSTGRES_BACKUP_TESTS : SQLITE_BACKUP_TESTS).map((file) => ({ name: `Test backup and restore: ${file}`, write: source('test', `backup/${file}`), content: () => backupFile(file, pkg) })),
    { name: 'Give the test’s newer app a migration of its own', write: 'src/test/resources/backup-test/migration/V9999__backup_test.sql', content: () => backupFile('V9999__backup_test.sql', pkg) },
    postgres
      ? { name: 'Let a restore suspend the pool while it swaps the database', edit: 'src/main/resources/application.properties', change: (text) => `${text.trimEnd()}\n${backupFile('postgres.properties', pkg)}` }
      : { name: 'Compile against sqlite-jdbc, for its backup API', edit: 'build.gradle.kts', change: withSqliteCompiled },
  ]
}

/**
 * The Spring AI version whose BOM versions the MCP server starter: Spring Boot's BOM doesn't manage
 * it, and 2.1 is the line built on Boot 4.2, as its autoconfigure module's pom names
 * (https://repo1.maven.org/maven2/org/springframework/ai/spring-ai-autoconfigure-mcp-server-webmvc/2.1.0/).
 */
const SPRING_AI_VERSION = '2.1.0'

/** The example's Kotlin and tests, by layer, in the app's `greeting` domain: a pure domain, its service, and the REST endpoint calling it. */
const GREETING_SOURCES = { domain: ['Greeting.kt'], service: ['Greetings.kt'], api: ['GreetingController.kt'] }
const GREETING_TESTS = { domain: ['GreetingTest.kt'] }

/** The example endpoint's test, which starts the context the app's other tests start (see `contextTest`). */
const GREETING_ENDPOINT_TEST = 'GreetingControllerTest.kt'

/** The example's MCP tool, the REST endpoint's twin calling the same service, and its test, in the `greeting` domain's `api` layer. */
const GREETING_TOOL = { main: 'GreetingTools.kt', test: 'GreetingToolsTest.kt' }

/** The steps writing [files], by layer, in the `greeting` domain of [source]'s [set], each named [named] it. */
const greetingFiles = ({ source, pkg }, set, files, named) =>
  Object.entries(files).flatMap(([layer, each]) => each.map((file) => ({ name: `${named}: ${file}`, write: source(set, `greeting/${layer}/${file}`), content: () => templateFile('greeting', file, pkg) })))

/**
 * The steps writing the example every app in [pkg] on [database] starts from, with [source] the path
 * of a file in the app's package: a pure domain and its service under a REST endpoint, each tested,
 * the endpoint's test through the [localApi] when there is one, which an MCP tool joins when the app
 * serves MCP (`mcpSteps`). The endpoint gives the OpenAPI document an operation from the start, so a
 * frontend's generated client, and the starter screen calling it, have one (ADR 0040).
 */
const greetingSteps = (place) => [
  ...greetingFiles(place, 'main', GREETING_SOURCES, 'Show a REST endpoint over a service and a pure domain'),
  ...greetingFiles(place, 'test', GREETING_TESTS, 'Test the example'),
  {
    name: `Test the example: ${GREETING_ENDPOINT_TEST}`,
    write: place.source('test', `greeting/api/${GREETING_ENDPOINT_TEST}`),
    content: () => contextTest(templateFile('greeting', GREETING_ENDPOINT_TEST, place.pkg), place.pkg, place, GREETING_TEST_IMPORTS),
  },
]

/** [text], build.gradle.kts, with Spring AI's MCP server starter for Spring MVC, versioned by Spring AI's BOM. */
function withMcpServer(text) {
  expect(text, DEPENDENCIES_BLOCK, 'build.gradle.kts')
  const starter = '\t// MCP beside REST, at /mcp, for AI agents (skrymer-ai ADR 0036).\n\timplementation("org.springframework.ai:spring-ai-starter-mcp-server-webmvc")\n'
  return `${text.replace(DEPENDENCIES_BLOCK, (block) => `${block}${starter}`).trimEnd()}

dependencyManagement {
\timports {
\t\tmavenBom("org.springframework.ai:spring-ai-bom:${SPRING_AI_VERSION}")
\t}
}
`
}

/**
 * [text], LocalApiSecurity.kt, with MCP's endpoint for the API key alone: the rule built from Spring
 * AI's endpoint property, so moving the endpoint moves the rule, and the guards' doc saying so.
 */
export function withMcpRule(text) {
  const anchors = {
    imports: /^import org\.springframework\.boot\.context\.properties\.EnableConfigurationProperties$/m,
    doc: /^ \*    renderer's calls, never reaches them, nor does the API key\.$/m,
    parameter: /^(\s*)credentials: LocalCredentials,$/m,
    rule: /^(\s*)authorize\(anyRequest, authenticated\)$/m,
  }
  for (const pattern of Object.values(anchors)) expect(text, pattern, 'LocalApiSecurity.kt')
  return text
    .replace(anchors.imports, (line) => `import org.springframework.ai.mcp.server.common.autoconfigure.properties.McpServerStreamableHttpProperties\n${line}`)
    .replace(anchors.doc, (line) => `${line}\n *    MCP (skrymer-ai ADR 0036) needs the API key alone, wherever Spring AI's endpoint property puts\n *    it: agents are external callers, and neither the shell nor the renderer calls it.`)
    .replace(anchors.parameter, (line, indent) => `${line}\n${indent}mcp: McpServerStreamableHttpProperties,`)
    .replace(anchors.rule, (line, indent) => `${indent}// MCP's endpoint, wherever its property puts it; the pattern matches the path itself too.\n${indent}authorize("\${mcp.mcpEndpoint}/**", hasAuthority(Caller.API_KEY.name))\n${line}`)
}

/**
 * The steps that serve MCP beside REST for an app in [pkg] with a local API (ADR 0036), when the
 * wizard's MCP question says so, with [source] the path of a file in the app's package: Spring AI's
 * MCP server, whose endpoint the local API's guards cover and only its API key reaches, the
 * transport that closes agents' sessions on a new key and on quit, the example's MCP tool beside its
 * REST endpoint, and their tests, through the client every tool's test connects with. Every piece of
 * MCP comes in these steps, so an app without them has no Spring AI and no MCP rule.
 */
const mcpSteps = ({ source, pkg }) => [
  { name: `Give the example an MCP tool beside its REST endpoint: ${GREETING_TOOL.main}`, write: source('main', `greeting/api/${GREETING_TOOL.main}`), content: () => templateFile('greeting', GREETING_TOOL.main, pkg) },
  { name: `Test the tool: ${GREETING_TOOL.test}`, write: source('test', `greeting/api/${GREETING_TOOL.test}`), content: () => templateFile('greeting', GREETING_TOOL.test, pkg) },
  { name: 'Close agents’ MCP sessions on a new key and on quit: McpTransport.kt', write: source('main', 'localapi/McpTransport.kt'), content: () => localApiFile('McpTransport.kt', pkg) },
  ...MCP_TESTS.map((file) => ({ name: `Test MCP's guards and sessions: ${file}`, write: source('test', `localapi/${file}`), content: () => localApiFile(file, pkg) })),
  { name: 'Let only the API key reach MCP', edit: source('main', 'localapi/LocalApiSecurity.kt'), change: withMcpRule },
  { name: 'Add Spring AI’s MCP server, for agents at /mcp', edit: 'build.gradle.kts', change: withMcpServer },
  { name: 'Serve MCP over streamable HTTP at /mcp', edit: 'src/main/resources/application.properties', change: (text) => `${text.trimEnd()}\n${localApiFile('mcp.properties', pkg)}` },
]

/** Whether [build], a root's own build, generates jOOQ with the plugin the wizard adds, whose task is `generateJooqClasses`. */
const generatesJooq = (build) => /\bdev\.monosoul\.jooq-docker\b|\bgenerateJooqClasses\b/.test(build)

/** The text of the root [read] reads' own Gradle build files, together: what its root-dependent parts judge it on. */
const rootBuildText = (read) => BUILD_FILES.map((file) => read(file) ?? '').join('\n')

/** Whether the root's build or its version catalog names Testcontainers, whose tests need Docker. */
const usesTestcontainers = (read) => /testcontainers/i.test(`${rootBuildText(read)}\n${read('gradle/libs.versions.toml') ?? ''}`)

/** Whether the root [read] reads generates jOOQ, judged on its own Gradle files, as its Testcontainers are. */
const rootGeneratesJooq = (read) => generatesJooq(rootBuildText(read))

/**
 * CI's steps after the check failing on any difference between jOOQ's classes and the commit, with
 * core's [committed]. A check the project names may not regenerate them, so then the classes are
 * regenerated first; the pack's check has, so then they are only compared.
 */
const jooqCompared = (committed, ownCheck) => [
  ...(ownCheck ? [{ name: 'Regenerate jOOQ’s classes from the migrations, up to date after the check', run: ['./gradlew', 'generateJooqClasses'] }] : []),
  committed(JOOQ_SOURCES, 'Fail when the committed jOOQ classes differ from the generated'),
]

/** The check's step regenerating jOOQ from the migrations (ADR 0030), with core's [regenerationStep]. */
const jooqRegenerated = (regenerationStep) =>
  regenerationStep({
    path: JOOQ_SOURCES,
    regenerate: ['./gradlew', 'generateJooqClasses'],
    source: 'the migrations generate',
    pending: 'these generated jOOQ files differ from HEAD or are untracked',
  })

/** Whether [build], a root's own build, writes the OpenAPI document as the wizard's does: its test task names the file. */
const documentsApi = (build) => /\bopenapi\.document\b/.test(build)

/** Whether the root [read] reads writes the OpenAPI document, judged on its own Gradle files. */
const rootDocumentsApi = (read) => documentsApi(rootBuildText(read))

/**
 * The check's build, whose test run regenerates the OpenAPI document, compared by core's
 * [regenerationStep] as any regeneration is (ADR 0040): the build and the document cost one Gradle run.
 */
const openApiBuilt = (regenerationStep) =>
  regenerationStep({
    path: OPENAPI_DOCUMENT,
    regenerate: ['./gradlew', 'build'],
    source: 'the controllers describe',
    pending: 'the generated OpenAPI document differs from HEAD or is untracked',
  })

/**
 * The embedded PostgreSQL's portable build (ADR 0037): theseus-rs's, of PostgreSQL 18, the newest
 * major past its first minors and the one the postgres service runs, for x86-64 Linux on glibc 2.36 or
 * newer, which it is built against (Debian 12). The release's tag is PostgreSQL's version and the
 * build's; the SHA-256 is the archive's, which the build refuses to run without.
 */
export const POSTGRESQL_BINARIES = {
  repository: 'theseus-rs/postgresql-binaries',
  version: '18.7.0',
  asset: 'postgresql-18.7.0-x86_64-unknown-linux-gnu.tar.gz',
  sha256: '53ca01952cb581145e4fb16b6b3b675da345a82879f350707b9f65863a0642f4',
}

/**
 * The major the app shipped before [POSTGRESQL_BINARIES]'s, which the upgrade's tests make a cluster
 * with and upgrade (ADR 0038): its newest release, for the same machine. It is no pin of the
 * scaffold's, which the weekly check would move to the newest major: bumping the pin to a new major
 * moves the old pin here, so the upgrade from what users run now stays tested.
 */
export const PREVIOUS_POSTGRESQL_BINARIES = {
  version: '17.12.0',
  asset: 'postgresql-17.12.0-x86_64-unknown-linux-gnu.tar.gz',
  sha256: 'af316b6e42266ec0a153bdc9194e0b1b5f12c9ce4f0b13d9a96dfca77d9aaecc',
}

/** The download URL of the theseus-rs [release]. */
const theseusUrl = ({ version, asset }) => `https://github.com/${POSTGRESQL_BINARIES.repository}/releases/download/${version}/${asset}`

/**
 * The Gradle part of an app in [pkg] on an embedded PostgreSQL: the task downloading and trimming the
 * pinned binaries, jOOQ's code generation on a throwaway cluster from them, and bootRun and the tests
 * running on them (see the template's comments), then the part every codegen block shares.
 */
const embeddedPostgresBuild = (pkg) => `${readFileSync(new URL('embedded-postgres/build.gradle.kts', import.meta.url), 'utf8')
  .replaceAll('{{package}}', pkg)
  .replaceAll('{{binaries}}', theseusUrl(POSTGRESQL_BINARIES))
  .replaceAll('{{sha256}}', POSTGRESQL_BINARIES.sha256)
  .replaceAll('{{previousBinaries}}', theseusUrl(PREVIOUS_POSTGRESQL_BINARIES))
  .replaceAll('{{previousSha256}}', PREVIOUS_POSTGRESQL_BINARIES.sha256)
  .replaceAll('{{migrations}}', MIGRATION_DIR)
  .replaceAll('{{jooqSources}}', JOOQ_SOURCES)
  .replaceAll('{{dropHash}}', JOOQ_DROP_HASH)}
${JOOQ_SOURCE_SET}`

/**
 * The Kotlin of an app's embedded PostgreSQL, in its `database` package: the server, the upgrade of a
 * cluster an older major made, the database as backup and restore use it, the context's hold on it and
 * the hooks starting and stopping it.
 */
const EMBEDDED_POSTGRES_SOURCES = ['EmbeddedPostgres.kt', 'ClusterUpgrade.kt', 'AppDatabase.kt', 'Clusters.kt', 'EmbeddedPostgresEnvironment.kt', 'EmbeddedPostgresContext.kt']

/** Its tests, on the binaries the app ships, and the upgrade's on the previous major's too. */
const EMBEDDED_POSTGRES_TESTS = ['EmbeddedPostgresTest.kt', 'ClusterUpgradeTest.kt', 'AppDatabaseTest.kt', 'ClustersTest.kt', 'EmbeddedPostgresContextTest.kt']

/**
 * The steps that keep an app in [pkg] on a PostgreSQL it runs itself (ADR 0037), with [source] the
 * path of a file in the app's package: the server's Kotlin and its tests, the hooks Spring Boot runs
 * from spring.factories for every context, slices too, the data source's comment, the test
 * classpath's data directory, and git ignoring the cluster bootRun makes.
 */
const embeddedPostgresSteps = ({ source, pkg }) => [
  ...EMBEDDED_POSTGRES_SOURCES.map((file) => ({ name: `Run PostgreSQL in the app: ${file}`, write: source('main', `database/${file}`), content: () => templateFile('embedded-postgres', file, pkg) })),
  ...EMBEDDED_POSTGRES_TESTS.map((file) => ({ name: `Test the app’s PostgreSQL: ${file}`, write: source('test', `database/${file}`), content: () => templateFile('embedded-postgres', file, pkg) })),
  {
    name: 'Start it as the environment is ready, and stop it with the context',
    write: 'src/main/resources/META-INF/spring.factories',
    content: () => `org.springframework.boot.EnvironmentPostProcessor=${pkg}.database.EmbeddedPostgresEnvironment
org.springframework.context.ApplicationContextInitializer=${pkg}.database.EmbeddedPostgresContext
`,
  },
  { name: 'Say where the data is', edit: 'src/main/resources/application.properties', change: (text) => `${text.trimEnd()}
${readFileSync(new URL('embedded-postgres/application.properties', import.meta.url), 'utf8')}` },
  { name: 'Point the tests at a data directory of their own', write: 'src/test/resources/test-data.properties', content: () => readFileSync(new URL('embedded-postgres/test-data.properties', import.meta.url), 'utf8') },
  { name: 'Keep the data bootRun writes out of git', edit: '.gitignore', change: (text) => `${text.trimEnd()}

### The PostgreSQL cluster bootRun makes ###
/data/
` },
]

/** The Gradle plugin that generates jOOQ's classes from the migrations, run by Flyway on a throwaway container (ADR 0030). */
const JOOQ_PLUGIN = { id: 'dev.monosoul.jooq-docker', version: '9.0.13' }

/**
 * jOOQ's code generation for an app in [pkg] on [database]: the codegen plugin, its `jooqCodegen`
 * classpath, versionless so Spring Boot's dependency management gives codegen the jOOQ and Flyway the
 * app runs (the plugin loads them over its own), and the `block` configuring it. Flyway applies the
 * versioned migrations only, never the dev seed, on a container of the image compose pins, and jOOQ's
 * Kotlin generator writes `<pkg>.jooq` into JOOQ_SOURCES, which is committed: no source set takes the
 * task's output, so compiling, the image's `docker build` included, never runs it and never needs
 * Docker. main compiles the committed directory, and every detekt task excludes it.
 */
function jooqParts({ database, pkg }) {
  const { image, flyway, jooq } = DEPENDENCIES.find(({ name }) => name === database)
  const dependencies = ['org.jooq:jooq-codegen', `org.flywaydb:${jooq.flyway ?? flyway.module}`, jooq.driver].map((dependency) => `jooqCodegen("${dependency}")`)
  const plugin = `id("${JOOQ_PLUGIN.id}") version "${JOOQ_PLUGIN.version}"`
  if (jooq.block) {
    // A build script's imports go at its top, before its plugins; the rest goes at the end.
    const [, imports = '', block] = /^((?:import .*\n)*)\n*([^]*)$/.exec(jooq.block(pkg))
    return { plugin, dependencies, block, imports: imports.trimEnd() }
  }
  const env = Object.entries(jooq.environment?.(jooq.password) ?? {}).map(([key, value]) => `"${key}" to "${value}"`)
  const container = jooq.jdbc
    ? `\t\timage {
\t\t\tname = "${image}"
\t\t\tenvVars = mapOf(${env.join(', ')})
\t\t}
\t\tdb {
\t\t\tusername = "root"
\t\t\tpassword = "${jooq.password}"
\t\t\tname = "${jooq.schema}"
\t\t\tport = ${jooq.port}
\t\t\tjdbc {
\t\t\t\tschema = "${jooq.jdbc}"
\t\t\t\tdriverClassName = "${jooq.driverClass}"
\t\t\t}
\t\t}`
    : `\t\timage {
\t\t\tname = "${image}"
\t\t}`
  const block = `// jOOQ's Kotlin is generated from the versioned migrations, which Flyway applies to a throwaway ${flyway.title}
// container of the image compose runs, into ${JOOQ_SOURCES}, which is committed: run generateJooqClasses after
// a migration and commit what changes. The check and CI regenerate it and fail on a difference (skrymer-ai ADR 0030).
val jooqSources = layout.projectDirectory.dir("${JOOQ_SOURCES}")

jooq {
\twithContainer {
${container}
\t}
}

tasks.generateJooqClasses {
\tschemas.set(listOf("${jooq.schema}"))
\t// Its tables are generated in the default schema, so the SQL names none, and runs on whatever database the app connects to.
\toutputSchemaToDefault.add("${jooq.schema}")
\tbasePackageName.set("${pkg}.jooq")
\tmigrationLocations.setFromFilesystem("${MIGRATION_DIR}")
\toutputDirectory.set(jooqSources)
\t// No source set takes the output, so compiling, as in the image's docker build, never runs the task or needs Docker.
\ttargetSourceSet.set("none")
\tusingJavaConfig {
\t\twithName("org.jooq.codegen.KotlinGenerator")
\t\tgenerate.withKotlinNotNullRecordAttributes(true)
\t}
${JOOQ_DROP_HASH}
}

${JOOQ_SOURCE_SET}`
  return { plugin, dependencies, block }
}

/**
 * The lines ending each database's one `tasks.generateJooqClasses` block, dropping jOOQ's
 * configuration hash from what the run generated. The hash is an MD5 of jOOQ's whole configuration,
 * the codegen database's URL and the output's absolute path among it: a container's random port, a
 * free port, a machine's path. Each run would change every class, so CI's comparison could never
 * pass. jOOQ records the schema version only while the hash is on (JavaGenerator.generate(
 * SchemaDefinition) at 3.21.9), and setup's check reads that version, so the hash stays on and its
 * line goes after the run, the comma before it with it (ADR 0030). Without the hash jOOQ never
 * skips a schema as up to date, so each run regenerates.
 */
const JOOQ_DROP_HASH = `\t// jOOQ stamps each class with a hash of its whole configuration, which holds the codegen database's URL and
\t// this machine's paths: each run drops it, so the classes change only with the migrations (skrymer-ai ADR 0030).
\tval generated = jooqSources.asFile
\tdoLast {
\t\tval hash = Regex(""",\\n[ \\t]*"configuration hash:[^"]*"(?=[,\\n])""")
\t\tgenerated.walk().filter { it.isFile && it.extension == "kt" }.forEach { file ->
\t\t\tval text = file.readText()
\t\t\tval stable = text.replace(hash, "")
\t\t\t// A layout the pattern misses would bring the hash back silently, so it fails here instead.
\t\t\tif ("\\"configuration hash:" in stable) throw GradleException("jOOQ's configuration hash is still in $file")
\t\t\tif (stable != text) file.writeText(stable)
\t\t}
\t}`

/**
 * The part of the codegen block every database shares: main compiling the committed directory, and
 * every detekt task leaving it out.
 */
const JOOQ_SOURCE_SET = `kotlin {
\tsourceSets.main {
\t\tkotlin.srcDir(jooqSources)
\t}
}

// detekt checks the code written by hand: every detekt task leaves the generated directory out.
tasks.matching { it.name.startsWith("detekt") }.withType<SourceTask>().configureEach {
\texclude { it.file.startsWith(jooqSources.asFile) }
}
`

/**
 * jOOQ's code generation block for an app in [pkg] on SQLite, which runs in no container: the plugin
 * connects to a file under build/ instead, which each run empties and whose folder it makes, since
 * the driver creates a missing file but not a missing folder. Its URL is `jdbc:sqlite:` and the
 * file's absolute path, with no host, as the plugin builds it from `schema://name`. Flyway migrates
 * SQLite's `main` schema, while jOOQ reads SQLite as having no schemas, so its own are cleared.
 */
const sqliteJooqBlock = (pkg) => `// jOOQ's Kotlin is generated from the versioned migrations, which Flyway applies to a throwaway SQLite
// file under build/, with no container, into ${JOOQ_SOURCES}, which is committed: run generateJooqClasses after
// a migration and commit what changes. The check and CI regenerate it and fail on a difference (skrymer-ai ADR 0030).
val jooqSources = layout.projectDirectory.dir("${JOOQ_SOURCES}")
val codegenDatabase = layout.buildDirectory.file("jooq/codegen.db")

jooq {
\t// SQLite is a file the driver opens: the URL is jdbc:sqlite: and the file's absolute path, with no host.
\twithoutContainer {
\t\tdb {
\t\t\thost = null
\t\t\tname = codegenDatabase.get().asFile.absolutePath
\t\t\tjdbc {
\t\t\t\tschema = "jdbc:sqlite"
\t\t\t\tdriverClassName = "org.sqlite.JDBC"
\t\t\t}
\t\t}
\t}
}

tasks.generateJooqClasses {
\t// Flyway migrates SQLite's main schema; jOOQ reads SQLite as having no schemas, so it is given none below.
\tschemas.set(listOf("main"))
\tbasePackageName.set("${pkg}.jooq")
\tmigrationLocations.setFromFilesystem("${MIGRATION_DIR}")
\toutputDirectory.set(jooqSources)
\t// No source set takes the output, so compiling never runs the task.
\ttargetSourceSet.set("none")
\tusingJavaConfig {
\t\twithName("org.jooq.codegen.KotlinGenerator")
\t\tgenerate.withKotlinNotNullRecordAttributes(true)
\t\tdatabase.schemata.clear()
\t}
\t// Each run migrates an empty file; the driver creates a missing file, but not its folder.
\tval codegenFile = codegenDatabase.get().asFile
\tdoFirst {
\t\tcodegenFile.delete()
\t\tcodegenFile.parentFile.mkdirs()
\t}
${JOOQ_DROP_HASH}
}

${JOOQ_SOURCE_SET}`

/** jOOQ's code generation for an app in [pkg] on [database], as a build file of the project's own adds it beside Spring Boot's plugins and its jOOQ starter. */
export function jooqBuild({ database, pkg }) {
  const { plugin, dependencies, block, imports } = jooqParts({ database, pkg })
  return `${imports ? `${imports}\n\n` : ''}plugins {\n\t${plugin}\n}\n\ndependencies {\n\timplementation("org.springframework.boot:spring-boot-starter-jooq")\n${dependencies.map((line) => `\t${line}\n`).join('')}}\n\n${block}`
}

/**
 * [text], the application class, loading the monitoring defaults below the app's own config, and
 * its `main` taking its arguments as a vararg, which it passes on without the copy detekt's
 * SpreadOperator reports for an array.
 */
export function withDefaults(text) {
  const app = /^@SpringBootApplication$/m
  const main = /^fun main\(args: Array<String>\)/m
  const imports = /^(import org\.springframework\.boot\.runApplication)$/m
  for (const pattern of [app, main, imports]) expect(text, pattern, 'the application class')
  return text
    .replace(imports, '$1\nimport org.springframework.context.annotation.PropertySource')
    .replace(app, '@SpringBootApplication\n@PropertySource("classpath:skrymer-ai-defaults.properties")')
    .replace(main, 'fun main(vararg args: String)')
}

/**
 * [text], Initializr's Testcontainers configuration, starting [database]'s image at the release
 * compose and the migration test run, not `latest`, which moves to a new major on its own.
 */
export function withPinnedImage(text, database) {
  const latest = new RegExp(`"${database}:latest"`)
  expect(text, latest, 'the Testcontainers configuration')
  return text.replace(latest, `"${DEPENDENCIES.find(({ name }) => name === database).image}"`)
}

/** [text], Initializr's context test, its empty body saying what it checks, which detekt asks of an empty block. */
export function withContextComment(text) {
  const empty = /fun contextLoads\(\) \{\s*\}/
  expect(text, empty, 'the context test')
  return text.replace(empty, 'fun contextLoads() {\n\t\t// Starting the context, on the test database, is the check.\n\t}')
}


/**
 * The Gradle daemon's memory. Its metaspace grows by 20 to 30 MiB with each build running jOOQ's
 * generation or the tests, and in the scaffold check's CI a build failed past 340 MiB of the default
 * 384. A day of `just check` runs is as many builds. Setting `org.gradle.jvmargs` replaces the
 * defaults, so the heap keeps its default 512 MiB, which no build ran short of, and only metaspace is
 * raised; the Kotlin daemon, which takes these when its own are unset, gets no more heap either.
 */
const GRADLE_PROPERTIES = `# The Gradle daemon's memory. Its metaspace grows with each build that runs jOOQ's code generation or the tests,
# and past the default 384 MiB a build fails. These keep the default heap and raise only metaspace; they replace
# the defaults, -Xmx512m and -XX:MaxMetaspaceSize=384m:
# https://docs.gradle.org/current/userguide/config_gradle.html#sec:configuring_jvm_memory
org.gradle.jvmargs=-Xmx512m -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8
`

/**
 * The build's part writing the OpenAPI document (ADR 0040): the test task names the committed file to
 * every run, relative to the project, the tests' working folder, so the task's inputs hold no absolute
 * path, and declares it as its output, so a hand edit or a deletion reruns the tests.
 */
const OPENAPI_BLOCK = `// The REST API's OpenAPI document, which springdoc-openapi, on the tests' classpath alone, generates from the
// controllers: each test run writes it to ${OPENAPI_DOCUMENT}, which is committed with the change. The check and CI
// regenerate it and fail on a difference (skrymer-ai ADR 0040).
tasks.test {
\tsystemProperty("openapi.document", "${OPENAPI_DOCUMENT}")
\toutputs.file("${OPENAPI_DOCUMENT}")
}
`

/** springdoc-openapi's dependency at [version], as a build names it: the tests' alone, as only they generate the document, so the app's jar and a desktop bundle ship none of it. */
const springdocDependency = (version = SPRINGDOC.version) => `testImplementation("${SPRINGDOC.module}:${version}")`

/** The OpenAPI document's part of application.properties: the document calls its responses JSON rather than `*\/*`. */
export const OPENAPI_PROPERTIES = `# The OpenAPI document the tests generate, committed as ${OPENAPI_DOCUMENT} (skrymer-ai ADR 0040), says the responses
# are JSON rather than */*. springdoc is on the tests' classpath alone, so the running app serves no document.
springdoc.default-produces-media-type=application/json
`

/** [text], a build.gradle.kts, with springdoc-openapi among its dependencies and its test task writing the OpenAPI document. */
export function withOpenApiDocument(text) {
  expect(text, DEPENDENCIES_BLOCK, 'build.gradle.kts')
  return `${text.replace(DEPENDENCIES_BLOCK, (block) => `${block}\t${springdocDependency()}\n`).trimEnd()}\n\n${OPENAPI_BLOCK}`
}

/** What a build file of the project's own adds to write the OpenAPI document. */
export const openApiBuild = () => `dependencies {\n\t${springdocDependency()}\n}\n\n${OPENAPI_BLOCK}`

/** The imports of the OpenAPI document's test, before those its context and caller add. */
const OPENAPI_TEST_IMPORTS = [
  'org.assertj.core.api.Assertions.assertThat',
  'org.junit.jupiter.api.Test',
  'org.junit.jupiter.api.condition.EnabledIfSystemProperty',
  'org.springframework.beans.factory.annotation.Autowired',
  'org.springframework.boot.test.context.SpringBootTest',
  'org.springframework.test.web.servlet.assertj.MockMvcTester',
  'tools.jackson.core.util.DefaultIndenter',
  'tools.jackson.core.util.DefaultPrettyPrinter',
  'tools.jackson.core.util.Separators',
  'tools.jackson.databind.DeserializationFeature',
  'tools.jackson.databind.SerializationFeature',
  'tools.jackson.databind.json.JsonMapper',
  'tools.jackson.module.kotlin.readValue',
  'java.io.File',
]

/**
 * The test writing the OpenAPI document for an app in [pkg] on [database]. It starts the context the
 * app's other tests start, by their annotations, so the test context cache gives it theirs: Initializr's
 * context test's, on the test database in a container where there is one, with MockMvc built on it; or
 * on a [localApi], the MockMvc tests', its request passing the guards as the UI's does. Imports sorted
 * as ktlint sorts them, java's last.
 */
function openApiDocumentTest(pkg, { database, localApi }) {
  return contextTest(templateFile('openapi', 'OpenApiDocumentTest.kt', pkg), pkg, { database, localApi }, OPENAPI_TEST_IMPORTS)
}

/** The imports of the example endpoint's test, before those of the context it starts. */
const GREETING_TEST_IMPORTS = [
  'org.assertj.core.api.Assertions.assertThat',
  'org.junit.jupiter.api.Test',
  'org.springframework.beans.factory.annotation.Autowired',
  'org.springframework.boot.test.context.SpringBootTest',
  'org.springframework.test.web.servlet.assertj.MockMvcTester',
]

/**
 * [template], a test of an app in [pkg] on [database] calling it through MockMvc, with [imports] and
 * the context the app's other tests start, by their annotations, so it shares theirs: Initializr's
 * context test's, on a Testcontainers database when the database runs in a container, with MockMvc
 * built on that context, or a desktop backend's [localApi] MockMvc tests', each request going
 * `.with(localCaller())`. A test outside the app's package imports the container's configuration.
 */
function contextTest(template, pkg, { database, localApi }, imports) {
  const container = !embedded(database) && !localApi
  const outside = template.match(/^package (.+)$/m)[1] !== kotlinPackage(pkg)
  const all = [
    ...imports,
    ...(container ? ['org.springframework.context.annotation.Import', ...(outside ? [`${kotlinPackage(pkg)}.TestcontainersConfiguration`] : [])] : []),
    ...(localApi
      ? [`${kotlinPackage(pkg)}.localapi.localCaller`, 'org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc']
      : ['org.springframework.web.context.WebApplicationContext']),
  ]
  const order = (name) => (name.startsWith('java.') ? `~${name}` : name)
  return template
    .replace('{{imports}}', all.sort((a, b) => (order(a) < order(b) ? -1 : 1)).map((name) => `import ${name}`).join('\n'))
    .replace('{{context}}', container ? '@Import(TestcontainersConfiguration::class)\n' : '')
    .replace('{{mockMvc}}', localApi ? '@AutoConfigureMockMvc\n' : '')
    .replace('{{field}}', localApi ? 'mvc: MockMvcTester' : 'context: WebApplicationContext')
    .replaceAll('{{mvc}}', localApi ? 'mvc' : 'MockMvcTester.from(context)')
    .replaceAll('{{caller}}', localApi ? '.with(localCaller())' : '')
}

/** The wizard's steps describing the REST API of an app in [pkg] on [database] in its committed OpenAPI document (ADR 0040). */
const openApiCreateSteps = ({ source, pkg, database, localApi }) => [
  { name: 'Describe the REST API in openapi.json, which every test run writes from the controllers', edit: 'build.gradle.kts', change: withOpenApiDocument },
  { name: 'Write the test that writes the OpenAPI document: OpenApiDocumentTest.kt', write: source('test', 'OpenApiDocumentTest.kt'), content: () => openApiDocumentTest(pkg, { database, localApi }) },
  { name: 'Have the OpenAPI document say the responses are JSON', edit: 'src/main/resources/application.properties', change: (text) => `${text.trimEnd()}\n${OPENAPI_PROPERTIES}` },
]

/**
 * springdoc-openapi in a build: a starter, or a catalog accessor of a library or bundle naming
 * springdoc, which Gradle spells dotted (libs.springdoc.openapi…) or in camelCase
 * (libs.springdocOpenapi…). A plugin's or a version's accessor is no starter.
 */
const SPRINGDOC_MARKER = /\bspringdoc-openapi-starter-web(?:mvc|flux)-(?:api|ui)\b|\blibs\.(?!plugins\.|versions\.)[\w.]*springdoc/i

/** A main or test source, Kotlin or Java, of the root's own project. */
const sourceIn = (dir) => new RegExp(`^src/${dir}/.+\\.(?:kt|java)$`)

/** The major of the Spring Boot plugin a root applies, read from its [build] or its version catalog's [catalog], or undefined where neither says. */
function bootMajor(build, catalog) {
  const major = build.match(/org\.springframework\.boot['"]\)?\s+version\s+['"](\d+)\./)?.[1] ?? catalog?.match(/^\s*spring-?boot\s*=\s*"(\d+)\./im)?.[1]
  return major && Number(major)
}

/**
 * How to add springdoc-openapi to a build on Spring Boot [major]: its 3.x line on Boot 4, its 2.8 line
 * on Boot 3, whose test takes Boot 3's packages, and both where the build doesn't say.
 */
function addingSpringdoc(major) {
  const webflux = ' (its -webflux-api starter on WebFlux)'
  if (major === 4) return `add springdoc-openapi as a test dependency, ${springdocDependency()}${webflux}`
  if (major === 3) return `add springdoc-openapi as a test dependency, ${springdocDependency(SPRINGDOC_BOOT_3)}${webflux}, its line for Spring Boot 3, whose test imports Jackson 2's com.fasterxml.jackson for tools.jackson`
  return `add springdoc-openapi for this Spring Boot version as a test dependency, ${springdocDependency()} on Spring Boot 4 or ${springdocDependency(SPRINGDOC_BOOT_3)} on Spring Boot 3${webflux}`
}

/**
 * The steps by hand for a Spring REST backend, one whose own main sources declare a `@RestController`
 * among its [files]: what of springdoc, the test task's property and the test writing the OpenAPI
 * document its build or its tests lack, then the document itself while it isn't there (ADR 0040).
 * Setup judges a single-module build, as the check and CI regenerate the root's document: controllers
 * in a subproject alone are past it. Setup writes none of it, as it edits no build.
 */
function openApiSteps(files, read) {
  const declares = (dir, marker) => files.some((file) => sourceIn(dir).test(file) && marker.test(read(file) ?? ''))
  if (!declares('main', /@RestController\b/)) return []
  const build = rootBuildText(read)
  const regenerate = OPENAPI_REGENERATE.join(' ')
  const written = declares('test', /\bopenapi\.document\b/)
  const lacks = [
    ...(SPRINGDOC_MARKER.test(build) ? [] : [addingSpringdoc(bootMajor(build, read('gradle/libs.versions.toml')))]),
    ...(documentsApi(build) ? [] : ["add the test task's openapi.document property and output"]),
    ...(written ? [] : ['add the test that writes the document']),
  ]
  if (lacks.length) {
    const file = buildFile(files)
    const groovy = file === 'build.gradle' ? ' The block is Kotlin DSL: translate it to Groovy for this build.gradle.' : ''
    const tail = `then run ${regenerate} and commit ${OPENAPI_DOCUMENT} (kotlin-spring's skills/backend-dev/references/openapi.md has the block and the test). Setup judges a single-module build, whose own src/main holds the controllers.${groovy}`
    // A document committed while no test writes it is the API described in another form: a test comparing against it, a task updating it.
    const todo =
      files.includes(OPENAPI_DOCUMENT) && !written
        ? `the OpenAPI document ${OPENAPI_DOCUMENT} is committed already, in a different form from the workflow's: here every test run writes the document from the controllers, rather than a test comparing against it and a task updating it, so the check and CI regenerate it and fail on a difference. To convert: ${lacks.join('; ')}; drop the test that compares against ${OPENAPI_DOCUMENT} and any task that updates it; ${tail}`
        : `describe the REST API in an OpenAPI document generated from the controllers and committed: ${lacks.join('; ')}; ${tail}`
    return [{ path: file, todo }]
  }
  return files.includes(OPENAPI_DOCUMENT) ? [] : [{ path: OPENAPI_DOCUMENT, todo: `is missing, though the build and its test write it: run ${regenerate}, which writes it from the controllers, and commit it.` }]
}
