---
type: llm
focus: { source: file, path: src/index.css }
---

The stylesheet defines the app's own type scale as Tailwind theme variables, in a `@theme` or `@theme inline` block: at least two `--text-*` font-size steps, each named for its role (such as `--text-title`, `--text-price` or `--text-body`), not one of Tailwind's stock size names (`xs`, `sm`, `base`, `lg`, `xl`, `2xl` to `9xl`), each with a real CSS length, not a placeholder such as `<size>`. A weight token, if there is one, is a `--font-weight-*` whose name is not also a font family the file defines with `--font-*` (so not `--font-weight-heading` beside `--font-heading`, nor `--font-weight-sans`). Pass if all hold; fail if the file has no role-named `--text-*` steps of its own.
