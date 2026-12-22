/**
 * The CI step that has Gradle retry Maven Central's 429 Too Many Requests for longer: one copy, which core
 * hands each pack's `ci` and `release` in their context, as packs load apart and can't import it. A
 * pack puts it after setup-gradle in a job that runs Gradle on the runner.
 *
 * Gradle retries a 429 only 3 times over about 3s; 6 tries from 2s, doubling, wait out about a minute.
 * A limit that lasts longer still fails the build.
 * The Gradle user home's gradle.properties reaches every build of the job, one a package script starts
 * too, and is read over the project's own. The scaffold check and the kotlin-spring Dockerfile set the
 * same values (a test holds them equal). It starts on a new line, as the file may not end in one.
 */
const HOME = '${GRADLE_USER_HOME:-$HOME/.gradle}'
const PROPERTIES = ['systemProp.org.gradle.internal.repository.max.tentatives=6', 'systemProp.org.gradle.internal.repository.initial.backoff=2000']

export const GRADLE_RETRIES = {
  name: 'Let Gradle wait out a rate limit',
  run: `mkdir -p "${HOME}"\nprintf '%s\\n' '' ${PROPERTIES.map((property) => `'${property}'`).join(' ')} >> "${HOME}/gradle.properties"`,
}
