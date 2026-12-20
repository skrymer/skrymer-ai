# A CI image build reads the runner's Gradle cache as a read-only named build context

The kotlin-spring Dockerfile ([0020](0020-the-app-runs-as-jvm-images-under-compose-monitored-by-prometheus-and-grafana.md)) builds the boot jar in a Gradle stage under a BuildKit cache mount for `/root/.gradle`. On a fresh CI runner that mount is empty, and setup-gradle's restored cache on the runner is not visible inside the build. So every image build in CI resolved every plugin and dependency from Maven Central again, without the retry properties the host build has (#266). Maven Central answered with 429 Too Many Requests, and the image step failed after the host build had passed from the cache (#286). This happened in the generated workflow's image step, in the react pack's `stack` Playwright project, which builds the images through compose, and in this repo's scaffold check.

## What the practice says

- **A cache mount is not kept in the GitHub Actions cache.** BuildKit doesn't save cache mounts there; Docker points to `buildkit-cache-dance` as the workaround ([Docker: cache management with GitHub Actions](https://docs.docker.com/build/ci/github-actions/cache/)).
- **A named build context replaces a stage.** `--build-context name=path` makes a local directory available to the build, and it overrides a stage defined as `FROM … AS name` ([docker buildx build](https://docs.docker.com/reference/cli/docker/buildx/build/#build-context)). Compose passes the same thing with `additional_contexts` ([Compose build specification](https://docs.docker.com/reference/compose-file/build/#additional_contexts)).
- **Gradle reads a shared cache read-only.** With `GRADLE_RO_DEP_CACHE` naming a directory that holds `modules-2`, "if a dependency is present in the read-only cache, it will not be downloaded", and a missing one is downloaded into the writable cache. The read-only cache is read without locking, and it is incubating ([Gradle: dependency caching](https://docs.gradle.org/current/userguide/dependency_caching.html#sec:shared-readonly-cache)).
- **Spring Boot's Dockerfile guidance builds the jar inside the image** in a multi-stage build ([Spring Boot: Dockerfiles](https://docs.spring.io/spring-boot/reference/packaging/container-images/dockerfiles.html)).

## Decision

- **The Dockerfile declares an empty stage that stands in for the cache.** `FROM scratch AS gradle-ro-cache` comes first. The Gradle step bind-mounts it, read-only, at `/gradle-ro-cache/modules-2`, beside the existing cache mount. It sets `GRADLE_RO_DEP_CACHE=/gradle-ro-cache` only when the mount holds a cache (`files-2.1`), so a build given no context, such as a local `docker build` or `docker compose build`, runs as before.
- **The Gradle step retries a download through a rate limit, as the host does.** `./gradlew bootJar` gets `-Dorg.gradle.internal.repository.max.tentatives=6 -Dorg.gradle.internal.repository.initial.backoff=2000`, the values #266 gave the scaffold check's host build.
- **The pack declares the context and core passes it.** The kotlin-spring service declares `buildContexts` by stage: the CI path (`$HOME/.gradle/caches/modules-2`), the variable compose reads (`GRADLE_RO_CACHE`), and the step by hand for a Dockerfile without the stage. The generated image step adds `--build-context gradle-ro-cache="$HOME/.gradle/caches/modules-2"` after the host build has filled the cache. The base compose file gives the service `additional_contexts: { gradle-ro-cache: "${GRADLE_RO_CACHE:-}" }`, which is empty unless the variable is set, so the empty stage stands in. As with a build argument, a Dockerfile gets the context only when it declares the stage.
- **The stack's job brings the cache to compose.** A web-e2e root that holds the `stack` project runs setup-gradle with `cache-read-only: true`. A job that has no cache entry of its own restores the most recent entry for the runner's OS, which is a backend job's ([setup-gradle caching](https://github.com/gradle/actions/blob/main/docs/setup-gradle.md)). The job then makes the module cache folder and sets `GRADLE_RO_CACHE` to it. This repo's scaffold job sets the same variable after its own setup-gradle step.
- **Existing projects are told, not edited.** The Dockerfile and the compose files belong to the project once they exist ([0003](0003-projects-adopt-through-an-idempotent-setup-skill.md)). A project's own Dockerfile that runs Gradle without the stage gets a step by hand. A Dockerfile that copies a jar built elsewhere gets none. A compose file of the project's own that builds the root without the context also gets a step by hand.

## Options weighed

- **buildkit-cache-dance.** It saves the cache mount into the Actions cache and restores it. But that is a second cache of the same dependencies beside setup-gradle's, it adds an action to every image job, and it does nothing for compose builds. It is the fallback if the read-only cache doesn't work in a real CI run.
- **Build the jar on the runner and copy it into the image.** It reuses the cache fully, but the image would no longer build itself locally or under compose, and it would move away from Spring Boot's multi-stage guidance.
- **A registry cache (`cache-to: type=registry` or `type=gha`).** This caches layers, not the cache mount. The Gradle layer changes whenever the source changes, so dependencies would still be downloaded. It would also need image pushes, which the workflow avoids because it only builds images to catch a broken Dockerfile.
- **Retries alone.** They help the build survive a short 429 burst, but every run still downloads everything, and a longer limit still fails the build. They are kept as the second line, for what the runner lacks.

## Consequences

- A warm runner's image build downloads only what the runner's cache lacks. The Gradle distribution is still downloaded inside the build, from services.gradle.org, not Maven Central.
- The named context is copied into BuildKit on each build, so a larger module cache takes longer to transfer.
- `GRADLE_RO_DEP_CACHE` is incubating. If Gradle changes or drops it, the build falls back to downloading, under the retries.
- Projects that already exist take the change by hand, from the release's upgrade notes and setup's steps.
