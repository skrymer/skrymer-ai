/**
 * The Content Security Policy of the shell's own pages, the failure page and the API key page: no
 * script at all, their preloads being all they run, and nothing fetched; their styles are inline.
 */
export const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

/** [text] with the characters HTML gives meaning to escaped, for a page with no script. */
export const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!
  )

/** The styles every page of the shell's shares. */
const COMMON_STYLE = `body{margin:0;padding:24px;font:14px/1.5 system-ui,sans-serif;background:#fafafa;color:#222}
h1{font-size:18px;margin:0 0 8px}
.actions{display:flex;gap:8px;margin-top:16px}
button{font:inherit;padding:6px 16px}`

/**
 * One of the shell's own pages: the document with its [title], escaped, the common styles and the
 * page's own [style], then its [body], which the caller has escaped. It has no script.
 */
export const shellPage = ({
  title,
  style,
  body,
}: {
  title: string
  style: string
  body: string
}) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
${COMMON_STYLE}
${style}
</style>
${body}
</html>
`

/**
 * The splash the app shows while it starts, as a data URL: the app's [name] and what it is [doing],
 * escaped, centred, with no script and nothing fetched.
 */
export const splashUrl = (name: string, doing: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escapeHtml(name)}</title><style>html{height:100%;display:grid;place-items:center;font:16px system-ui;background:#fafafa;color:#333}</style><p>${escapeHtml(doing)}</p>`
  )}`
