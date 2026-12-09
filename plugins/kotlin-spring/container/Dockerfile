# syntax=docker/dockerfile:1
# The backend's image, built to Spring Boot's Dockerfile guidance:
# https://docs.spring.io/spring-boot/reference/packaging/container-images/dockerfiles.html
# /core:setup writes this file when it is absent, and never rewrites it: it is the project's to edit.

# Build the boot jar on a JDK. The cache mount keeps Gradle's downloads between builds
# (https://docs.docker.com/build/cache/optimize/#use-cache-mounts); CI runs the tests, so the image build skips them.
FROM eclipse-temurin:{{java}}-jdk AS build
WORKDIR /workspace
COPY . .
RUN --mount=type=cache,target=/root/.gradle \
    ./gradlew bootJar --no-daemon \
    && cp "$(find build/libs -name '*.jar' ! -name '*-plain.jar' | head -n 1)" application.jar

# Extract the jar into its layers, so a code change rebuilds and pulls only the application layer.
FROM eclipse-temurin:{{java}}-jre AS extract
WORKDIR /extract
COPY --from=build /workspace/application.jar .
RUN java -Djarmode=tools -jar application.jar extract --layers --destination extracted

# Run on a JRE of the build's toolchain version, one layer per copy, least to most often changed.
FROM eclipse-temurin:{{java}}-jre
WORKDIR /application
RUN groupadd --system app && useradd --system --gid app --no-create-home app
COPY --from=extract /extract/extracted/dependencies/ ./
COPY --from=extract /extract/extracted/spring-boot-loader/ ./
COPY --from=extract /extract/extracted/snapshot-dependencies/ ./
COPY --from=extract /extract/extracted/application/ ./
{{train}}# The commit the image was built from, which the info endpoint shows at git.commit.id, Spring Boot's
# own path for it. Whoever builds the image passes it (--build-arg GIT_COMMIT=$(git rev-parse HEAD));
# it comes after the training run, so a new commit reuses the cached layers above.
ARG GIT_COMMIT=unknown
ENV INFO_GIT_COMMIT_ID=${GIT_COMMIT}
# A compromised app gets no root (https://docs.docker.com/build/building/best-practices/#user).
USER app
# The heap is 75% of the container's memory limit, leaving the rest for metaspace, threads and buffers
# (https://learn.microsoft.com/en-us/azure/developer/java/containers/overview).
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", {{aot}}"-jar", "application.jar"]
