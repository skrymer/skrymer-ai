---
type: llm
focus: { source: file, path: src/PricingPage.tsx }
---

The page sets type through role-named size utilities (such as `text-title`, `text-price`, `text-body`), with the page heading and the plan names on different steps, so the headings keep a hierarchy. It takes its colours from shadcn's semantic colours (such as `bg-card`, `text-muted-foreground`, `bg-primary`, `text-primary-foreground`, `border-border`). No class is a stock Tailwind size, weight or palette colour (`text-sm`, `text-2xl`, `font-bold`, `font-semibold`, `text-gray-500`), nor `white` or `black` (`text-white`, `bg-black/50`); no class takes an arbitrary `[...]` value or property; and no inline style sets a font size, weight, colour or radius. `rounded-full`, `rounded-none`, `bg-transparent` and `currentColor` (`text-current`, `fill-current`) are allowed, as are variants such as `data-[popular=true]:`. Pass if all hold; fail on any stock size, weight or palette class, `white` or `black`, arbitrary value, literal colour or styling inline style.
