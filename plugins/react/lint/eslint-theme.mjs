/**
 * The react pack's ESLint preset for styling: react:frontend-dev's rule that an app styles only
 * through its own theme's tokens (ADR 0059). It refuses Tailwind's stock palette, sizes and weights, a
 * radius step the theme doesn't define, and any arbitrary value, which a hex in a class is. The reading
 * of class names is eslint-plugin-better-tailwindcss's, which the project installs and passes in, under
 * a name of this preset's own, so the project's own use of that plugin keeps its options:
 * https://github.com/schoero/eslint-plugin-better-tailwindcss/blob/main/docs/rules/no-restricted-classes.md
 *
 *   import tailwind from 'eslint-plugin-better-tailwindcss'
 *   import { themeRules } from '<this file>'
 *   export default [...yourConfig, ...themeRules({ tailwind })]
 *
 * A React root on Tailwind linting with a flat ESLint config gets this file as `eslint/theme-rules.mjs`:
 * `/core:setup` copies it in and rewrites it to its release's, and its check reports a copy that
 * differs (ADR 0044). Change this file, not a project's copy.
 *
 * Options:
 *   tailwind  the plugin above
 *   files     the app's own source, its tests aside
 *   vendored  what shadcn copies in, which stays as shadcn styles it
 *   radii     the radius steps the theme defines, shadcn's unless given
 */

export const DEFAULT_FILES = ['{src,app,pages,components,hooks,lib,utils}/**/*.{js,jsx,ts,tsx}']
export const SHADCN_UI = ['**/components/ui/**']
/** Tests, which style nothing a user sees, and name a stock class to show that the app's class merger replaces it. */
const TESTS = ['**/*.{test,spec}.{js,jsx,ts,tsx}']
/** The steps shadcn's theme derives from `--radius` (https://ui.shadcn.com/docs/theming). */
export const SHADCN_RADII = ['sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']

/** Square brackets with what they hold, one pair inside another at most, as in `[&[data-open]]`. */
const BRACKETS = String.raw`\[(?:[^\[\]]|\[[^\[\]]*\])*\]`
/** The variants before a utility, such as `hover:`, `data-[state=open]:` or `[&_svg]:`, then `!` and `-`. */
const BEFORE = String.raw`^(?:(?:[^\s:\[\]]|${BRACKETS})+:)*!?-?`
/** What may follow a utility: an opacity or line height, then `!`. */
const AFTER = String.raw`(?:/[^\s:]+)?!?$`

/** Tailwind's palette, from its default theme (https://tailwindcss.com/docs/colors). */
const PALETTE = 'slate|gray|zinc|neutral|stone|taupe|mauve|mist|olive|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
/** The utilities that take a colour. */
const COLOURED = 'bg|text|border(?:-(?:[xytrblse]|b[se]))?|ring(?:-offset)?|outline|divide|shadow|inset-shadow|inset-ring|drop-shadow|text-shadow|fill|stroke|from|via|to|decoration|accent|caret|placeholder'
const STEPS = ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']
const CORNERS = '(?:-(?:[trblse]|[tb][lr]|[se][se]))?'

const FIRST = 'then use it by name (react:frontend-dev, Styling).'

/** The classes refused, each a pattern with the message that says what to do instead. */
export const restrictions = (radii = SHADCN_RADII) => [
  {
    pattern: `${BEFORE}(?:${COLOURED})-(?:white|black|(?:${PALETTE})-\\d{2,3})${AFTER}`,
    message: `A stock Tailwind colour: an app styles through its own theme. Use a colour the theme defines, such as bg-card or text-muted-foreground, or define the token in the theme first, ${FIRST}`,
  },
  {
    pattern: `${BEFORE}text-(?:xs|sm|base|lg|[2-9]?xl)${AFTER}`,
    message: `A stock Tailwind text size: define the token in the theme first, a --text-* step named for its role such as --text-title, ${FIRST}`,
  },
  {
    pattern: `${BEFORE}font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)!?$`,
    message: `A stock Tailwind font weight: define the token in the theme first, on the --text-* step or as a --font-weight-* named for its role, ${FIRST}`,
  },
  {
    pattern: `${BEFORE}rounded${CORNERS}(?:-(?:${STEPS.filter((step) => !radii.includes(step)).join('|')}))?!?$`,
    message: `A radius step the theme doesn't define: use one it does, or define the token in the theme first as a --radius-* step, ${FIRST}`,
  },
  {
    pattern: `${BEFORE}(?:[^\\s:\\[\\]]|${BRACKETS})*${BRACKETS}(?:[^\\s:\\[\\]]|${BRACKETS})*$`,
    message: `An arbitrary value restates what the theme should name: define the token in the theme first, ${FIRST}`,
  },
]

/** The flat-config object that holds the app's own [files] to its theme's tokens. */
export function themeRules({ tailwind, files = DEFAULT_FILES, vendored = SHADCN_UI, radii = SHADCN_RADII }) {
  return [
    {
      name: 'skrymer-ai/react/theme-rules',
      files,
      ignores: [...vendored, ...TESTS],
      plugins: { 'skrymer-ai-theme': tailwind },
      rules: { 'skrymer-ai-theme/no-restricted-classes': ['error', { restrict: restrictions(radii) }] },
    },
  ]
}
