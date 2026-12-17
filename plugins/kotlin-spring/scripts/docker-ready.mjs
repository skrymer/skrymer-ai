#!/usr/bin/env node
/**
 * The build step's readiness probe for a root whose tests run in Testcontainers, which the sign-off's
 * preflight runs (skrymer-ai ADR 0042): exits 0 when the Docker host Testcontainers would use answers,
 * and 1 when it doesn't. It needs no docker CLI, since Testcontainers needs none: it finds the host as
 * Testcontainers does and pings the Engine API there. It prints nothing and starts nothing.
 */

import { existsSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PING_TIMEOUT_MS = 5000

/** The `key=value` lines of a Java properties file, its escapes (`\:`, `\=`) undone. */
export function properties(text) {
  const entries = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^[#!]/.test(line))
    .map((line) => /^((?:\\.|[^=:\s])+)\s*[=:\s]\s*(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, key, value]) => [key, value].map((part) => part.replace(/\\(.)/g, '$1')))
  return Object.fromEntries(entries)
}

/**
 * The Docker host Testcontainers connects to, as a URL, in the order it tries them: Testcontainers
 * Cloud's `tc.host` (TC_HOST, or the property its agent writes); DOCKER_HOST, a Podman socket included
 * (https://java.testcontainers.org/supported_docker_environment/); `docker.host` in
 * ~/.testcontainers.properties, environment first (https://java.testcontainers.org/features/configuration/);
 * else the first default socket that exists: the system one, Docker Desktop's and rootless Docker's.
 */
export function dockerHost({ env = process.env, home = homedir(), exists = existsSync, read = (file) => readFileSync(file, 'utf8') } = {}) {
  let props = {}
  try {
    props = properties(read(join(home, '.testcontainers.properties')))
  } catch {}
  const set = (value) => value?.trim() || undefined
  const configured = set(env.TC_HOST) ?? set(props['tc.host']) ?? set(env.DOCKER_HOST) ?? set(env.TESTCONTAINERS_DOCKER_HOST) ?? set(props['docker.host'])
  if (configured) return configured
  const runtime = env.XDG_RUNTIME_DIR || (process.getuid ? `/run/user/${process.getuid()}` : undefined)
  const sockets = ['/var/run/docker.sock', join(home, '.docker', 'run', 'docker.sock'), join(home, '.docker', 'desktop', 'docker.sock'), ...(runtime ? [join(runtime, 'docker.sock')] : [])]
  const socket = sockets.find((path) => exists(path))
  return socket ? `unix://${socket}` : undefined
}

/**
 * Whether the Docker host at [url] answers within [timeout] ms: a unix socket's Engine API answers
 * `GET /_ping` with 200 (https://docs.docker.com/reference/api/engine/version/v1.47/#tag/System/operation/SystemPing);
 * a tcp host, TLS or not, accepts a connection. A scheme this can't reach, such as ssh, is taken as
 * answering, so the sign-off stops only on a host it saw fail.
 */
export function answers(url, timeout = PING_TIMEOUT_MS) {
  if (!url) return Promise.resolve(false)
  return new Promise((resolve) => {
    const unix = /^unix:\/\/(.+)$/.exec(url)?.[1]
    if (unix) {
      const ping = request({ socketPath: unix, path: '/_ping', timeout }, (response) => {
        response.resume()
        resolve(response.statusCode === 200)
      })
      ping.once('timeout', () => ping.destroy())
      ping.once('error', () => resolve(false))
      ping.end()
      return
    }
    const tcp = /^(?:tcp|https?):\/\/\[?([^\]/]+?)\]?:(\d+)/.exec(url)
    if (!tcp) return resolve(true)
    const socket = connect({ host: tcp[1], port: Number(tcp[2]), timeout })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('timeout', () => socket.destroy(new Error('timed out')))
    socket.once('error', () => resolve(false))
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = (await answers(dockerHost())) ? 0 : 1
