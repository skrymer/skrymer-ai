# Libraries whose injected styles get-nonce doesn't reach

The built app's page allows a `<style>` element only with the page's nonce (skrymer-ai ADR 0053).
`applyStyleNonce()` hands the nonce to get-nonce, which covers what Radix injects through
`react-style-singleton`: its dialogs, popovers and menus. These need more.

## Radix's Select and ScrollArea

Each viewport renders a `<style>` that hides the native scrollbar, with the nonce of its own `nonce`
prop alone. Pass it, in shadcn's `ui/select.tsx` and `ui/scroll-area.tsx` too:

```tsx
import { getNonce } from 'get-nonce'

<SelectPrimitive.Viewport nonce={getNonce()} …>
<ScrollAreaPrimitive.Viewport nonce={getNonce()} …>
```

## sonner

sonner injects its stylesheet as it is imported, and takes no nonce. Import the stylesheet it ships
beside its `Toaster`, so Vite serves it from the app's own origin:

```tsx
import { Toaster as Sonner } from 'sonner'
import 'sonner/dist/styles.css'
```

Its own injection is still tried and reported as a violation, which fails `verify.mjs app csp`. Take it
out of the bundle in `vite.config.ts`, as for vaul below:

```ts
/** Each injects its styles as it is imported, and takes no nonce: the app loads its stylesheet instead. */
const withoutInjection = {
  name: 'without-injected-styles',
  transform(code: string, id: string) {
    if (!/[\\/](?:sonner|vaul)[\\/]dist[\\/]index\.mjs/.test(id)) return
    return code.replace(/^__insertCSS\(.*\);?$/m, '')
  },
}

export default defineConfig({ plugins: [withoutInjection, react(), tailwindcss()] })
```

## vaul, shadcn's Drawer

vaul injects its styles the same way, and the transform above covers it. Its `package.json` doesn't
export the stylesheet it ships, so give it a name in `vite.config.ts`, then import `vaul/style.css` in
`ui/drawer.tsx`:

```ts
resolve: {
  alias: { 'vaul/style.css': resolve(import.meta.dirname, './node_modules/vaul/style.css') },
}
```

## Another library

Read `verify.mjs app csp` on the screen that uses it, then look in the library for `nonce`. If it takes
one, pass `getNonce()`. If it takes none, load the stylesheet it ships, and take its own injection out
of the bundle, or it is still reported. Never add `'unsafe-inline'`, and never patch
`document.createElement` to put the nonce on every style: that allows any script's style, which the
nonce is there to refuse.
