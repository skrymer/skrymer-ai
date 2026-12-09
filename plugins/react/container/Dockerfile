# syntax=docker/dockerfile:1
# The frontend's image: built with the root's package manager, served by unprivileged nginx
# (https://github.com/nginx/docker-nginx-unprivileged). /core:setup writes this file when it is
# absent, and never rewrites it: it is the project's to edit.

# Build the app. The manifest and lockfile go first, so a code change reuses the installed
# dependencies, and a cache mount keeps the package manager's downloads between builds
# (https://docs.docker.com/build/cache/optimize/#use-cache-mounts).
FROM {{base}} AS build
WORKDIR /app
{{setup}}COPY {{manifests}}
RUN {{install}}
COPY . .
RUN {{build}}

# Serve the build output on port 8080 as the image's non-root nginx user.
FROM nginxinc/nginx-unprivileged:1.30-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/{{out}} /usr/share/nginx/html
USER nginx
EXPOSE 8080
