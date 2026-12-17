import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tempDir } from '../../core/scripts/temp-dir.mjs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { answers, dockerHost, properties } from './docker-ready.mjs'

const SCRIPT = fileURLToPath(new URL('./docker-ready.mjs', import.meta.url))

/** A home with [props] as its ~/.testcontainers.properties, none when null. */
function homeWith(props) {
  const home = tempDir('docker-ready-')
  if (props !== null) writeFileSync(join(home, '.testcontainers.properties'), props)
  return home
}

/** A fake Engine API on a unix socket in a fresh dir, answering /_ping with [status]. */
async function daemon(status = 200) {
  const socket = join(tempDir('docker-sock-'), 'docker.sock')
  const server = createServer((request, response) => {
    response.statusCode = request.url === '/_ping' ? status : 404
    response.end('OK')
  })
  await new Promise((resolve) => server.listen(socket, resolve))
  return { socket, close: () => new Promise((resolve) => server.close(resolve)) }
}

/** The probe run as the preflight runs it, its exit code. */
const probe = (env) =>
  new Promise((resolve) => spawn('node', [SCRIPT], { env: { PATH: process.env.PATH, ...env }, stdio: 'ignore' }).once('exit', resolve))

test('the Docker host is found as Testcontainers finds it: Testcontainers Cloud, then DOCKER_HOST, then docker.host in its properties, then a default socket', () => {
  // Given a home whose properties name a docker.host with escaped colons, and one whose properties name Testcontainers Cloud
  const props = homeWith('docker.host=tcp\\://10.0.0.5\\:2375\n')
  const cloud = homeWith('tc.host=tcp://127.0.0.1:41234\ndocker.host=tcp://10.0.0.5:2375\n')
  const bare = homeWith(null)
  const none = () => false

  // When the host is resolved with and without DOCKER_HOST, and with only a rootless socket
  const found = [
    dockerHost({ env: {}, home: props, exists: none }),
    dockerHost({ env: { DOCKER_HOST: 'unix:///run/user/1000/podman/podman.sock' }, home: props, exists: none }),
    dockerHost({ env: { DOCKER_HOST: 'unix:///var/run/docker.sock' }, home: cloud, exists: none }),
    dockerHost({ env: { XDG_RUNTIME_DIR: '/run/user/1000' }, home: bare, exists: (path) => path === '/run/user/1000/docker.sock' }),
    dockerHost({ env: {}, home: bare, exists: none }),
  ]

  // Then each is the one Testcontainers would connect to, and a machine with none has none
  assert.deepEqual(found, ['tcp://10.0.0.5:2375', 'unix:///run/user/1000/podman/podman.sock', 'tcp://127.0.0.1:41234', 'unix:///run/user/1000/docker.sock', undefined])
})

test('a properties file is read as Java reads one, comments skipped and escapes undone', () => {
  // Given a properties file with a comment, a colon separator and an escaped value
  const text = '# written by the agent\ntc.host : tcp\\://localhost\\:1234\n! another comment\nchecks.disable=true\n'

  // When it is read
  const read = properties(text)

  // Then each key holds its plain value
  assert.deepEqual(read, { 'tc.host': 'tcp://localhost:1234', 'checks.disable': 'true' })
})

test('a daemon on a Podman socket named by DOCKER_HOST is ready with no docker CLI on the PATH', async () => {
  // Given a Docker-compatible API answering on a socket, and a PATH with node alone
  const { socket, close } = await daemon()

  // When the probe runs against it, then against a socket with nothing listening
  const ready = await probe({ DOCKER_HOST: `unix://${socket}`, HOME: homeWith(null) })
  const missing = await probe({ DOCKER_HOST: `unix://${socket}.gone`, HOME: homeWith(null) })
  await close()

  // Then the live one is ready and the dead one isn't
  assert.deepEqual([ready, missing], [0, 1])
})

test('a daemon whose ping fails is not ready, and a host the probe can’t reach by its scheme is left to the build', async () => {
  // Given an API that answers its ping with 500
  const { socket, close } = await daemon(500)

  // When it is pinged, and an ssh host is asked about
  const failing = await answers(`unix://${socket}`)
  await close()
  const ssh = await answers('ssh://me@build-box')

  // Then the failing ping is not ready, and ssh is taken as answering
  assert.deepEqual([failing, ssh], [false, true])
})

test('a tcp host is ready when it accepts a connection, and not when nothing listens there', async () => {
  // Given a server on a free tcp port, and that port once closed
  const server = createServer((_, response) => response.end('OK'))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  // When each is asked about
  const open = await answers(`tcp://127.0.0.1:${port}`)
  await new Promise((resolve) => server.close(resolve))
  const closed = await answers(`tcp://127.0.0.1:${port}`)

  // Then only the listening one is ready
  assert.deepEqual([open, closed], [true, false])
})
