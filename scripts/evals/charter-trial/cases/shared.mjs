/** What every case's app is served by: a JSON API over `web/app.mjs`'s routes, and one page. */
export const SERVER = `import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { routes } from './app.mjs'

const page = () => readFileSync(new URL('./public/index.html', import.meta.url))

export function start(port = 0) {
  const handle = routes()
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (!url.pathname.startsWith('/api/')) return res.writeHead(200, { 'content-type': 'text/html' }).end(page())
    let text = ''
    for await (const chunk of req) text += chunk
    const [status, body] = handle(req.method, url.pathname.slice(4), text ? JSON.parse(text) : {}, url.searchParams)
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await start()
  console.log(\`Local: http://127.0.0.1:\${server.address().port}/\`)
}
`

/** A page around [body], whose script gets `api(method, path, body)`. */
export const page = (title, body, script) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${title}</title>
<h1>${title}</h1>
${body}
<p id="message" role="status"></p>
<script type="module">
const $ = (id) => document.getElementById(id)
const api = async (method, path, body) => {
  const res = await fetch('/api' + path, { method, body: body && JSON.stringify(body) })
  const answer = await res.json()
  // Reading the list again after a refusal must not take the refusal away.
  if (method !== 'GET' || !res.ok) $('message').textContent = res.ok ? '' : answer.error
  return answer
}
const line = (text, ...actions) => {
  const li = document.createElement('li')
  li.textContent = text + ' '
  for (const [name, act] of actions) {
    const button = document.createElement('button')
    button.textContent = name
    button.onclick = async () => { await act(); await show() }
    li.append(button)
  }
  return li
}
${script}
await show()
</script>
</html>
`
