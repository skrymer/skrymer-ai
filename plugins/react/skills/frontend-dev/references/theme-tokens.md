# Theme tokens: adding one and registering it

The detail behind [`frontend-dev`](../SKILL.md)'s rule that a value the theme lacks becomes the app's token first.

**A value the theme lacks becomes the app's token first.** A fresh shadcn scaffold has colours
and a radius but no type scale of its own. When the UI needs one, or any step the theme lacks,
add it to the theme before its first use, each step named for its role, then use it. The
snippet shows the shape only: the values are the app's to choose, from its design doc or for
its screens, never these placeholders.

```css
@theme {
  --text-title: <size>;
  --text-title--line-height: <line-height>;
  --text-title--font-weight: <weight>;
  --font-weight-strong: <weight>;
}
```

A literal value goes in `@theme`. A token that points at another variable goes in `@theme
inline`. A new colour is defined under `:root` and `.dark` and mapped in `@theme inline`
(`--color-warning: var(--warning)`). With a design doc, the value comes from it, and a step the
doc lacks is added there in the same change. Without one, choose the values and carry on. Don't
stall asking for a doc, and don't fall back to a stock class or a raw value in the meantime.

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
