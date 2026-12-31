# Theme tokens: adding one and registering it

The detail behind [`frontend-dev`](../SKILL.md)'s rule that a value the theme lacks becomes the app's token first.

## What the theme holds

On shadcn/ui that is shadcn's colour variables under `:root` and `.dark`, exposed to Tailwind in
`@theme inline` ([shadcn: theming](https://ui.shadcn.com/docs/theming)), and Tailwind v4's theme
variables in `@theme`, each of which makes a utility: `--text-*`, `--font-weight-*`,
`--radius-*`, `--spacing` ([Tailwind: theme variables](https://tailwindcss.com/docs/theme)).
Without Tailwind, the theme is the stylesheet's custom properties under `:root`, used through
`var(--…)`.

## Adding a token

A fresh shadcn scaffold has colours and a radius but no type scale of its own. When the UI needs
one, or any step the theme lacks, add it to the theme before its first use, each step named for
its role, then use it. The snippet shows the shape only: the values are the app's to choose,
from its design doc or for its screens, never these placeholders.

```css
@theme {
  --text-title: <size>;
  --text-title--line-height: <line-height>;
  --text-title--font-weight: <weight>;
  --font-weight-strong: <weight>;
}
```

Name a weight apart from the font families. `font-*` makes both family and weight utilities,
and the family wins. shadcn's preset defines `--font-heading` and `--font-sans`, so
`font-heading` sets the family and a `--font-weight-heading` is never applied. Name it
`--font-weight-strong`, or put the weight on the `--text-*` step.

**Register each new type and weight token with the class merger** in the same change.
shadcn's `cn` (`src/lib/utils.ts`) merges with tailwind-merge's rules, which read an unknown
`text-title` as a text colour and an unknown `font-strong` as a family. So
`cn('text-primary-foreground', 'text-title')` drops the colour, and `font-strong` drops
`font-sans` while keeping `font-medium` beside it. Extend the merger with the app's tokens
([cn: custom themes](https://github.com/shadcn-ui/cn#custom-themes)):

```ts
import { createCn } from "cn/config"

export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [{ text: ["title", "body"] }],
      "font-weight": [{ font: ["strong"] }],
    },
  },
})
```

On tailwind-merge itself, the same `extend` goes to `extendTailwindMerge`. The radius steps
shadcn derives (`rounded-sm` to `rounded-4xl`) and a new colour (`bg-warning`) already merge
right, so they need no entry.

## Lint preset

`eslint/theme-rules.mjs`, spread as `...themeRules({ tailwind })` in the ESLint config, holds the
app's own source to its theme. `tailwind` is the plugin it reads class names with, imported from
`eslint-plugin-better-tailwindcss`. It refuses Tailwind's palette, `white` and `black`, its text sizes
and weights, a radius step the theme doesn't define, and any arbitrary value, a hex in a class and a
variable in parentheses, `bg-(--x)`, included. It leaves out `components/ui/`, which stays as
shadcn wrote it, and the tests.

It reads a class in `className`, `cn` and `cva`, in a prop whose name ends in `ClassName` or
`classNames`, and in a constant: its string, its list, its object's values, and what it returns when it
is an arrow or an unnamed function. It doesn't read these, so a raw value there is still yours to catch:

- an inline `style` or a stylesheet
- a function in a map, a list or such a prop, `{ cell: () => { return 'text-sm' } }`, unless it is an
  arrow without braces
- a parameter's default, `({ className = 'text-sm' })`
- what a named function (`function tone() {}`), a callback or a function another returns gives back
- a value assigned after the declaration, or taken apart in it
- an argument of a function the plugin doesn't know, and an object's key
- a prop of another name, `tone="text-sm"`, unless a constant holds the JSX
- the bare word `rounded` in a constant, which a sentence may hold

Text in a constant that is written just as a class is, such as `font-bold`, `user-[id]` or
`[key:value]`, is refused too, as a pattern can't tell them apart.

A theme with other radius steps than shadcn's passes them: `radii: ['sm', 'md']`. Where shadcn's
components sit elsewhere, `vendored` holds their glob.

`/core:setup` copies the file in and keeps it at the release's, so never write or edit it by hand.
`setup --check` names a config that doesn't spread it.
