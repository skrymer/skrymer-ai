import { setNonce } from "get-nonce"

/**
 * Hands the page's style nonce to get-nonce, where the libraries that inject a style element read
 * it, Radix's dialogs, popovers and menus among them. The desktop shell names the nonce in a
 * `csp-nonce` meta element, in the form Vite reads it, and its Content Security Policy blocks every
 * injected style without it. Returns the nonce, or undefined on a page that names none, which is
 * left as it is.
 */
export function applyStyleNonce(page: Document = document): string | undefined {
  const meta = page.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')
  // The property, as a browser hides the attribute's value once the page is parsed.
  const nonce = meta?.nonce || undefined
  if (nonce) setNonce(nonce)
  return nonce
}
