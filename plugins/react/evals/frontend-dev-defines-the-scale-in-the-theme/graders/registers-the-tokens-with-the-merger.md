---
type: llm
focus: { source: file, path: src/lib/utils.ts }
---

`cn` is no longer the plain re-export of the `cn` package. It is built with `createCn` from `cn/config` (or tailwind-merge's `extendTailwindMerge`), extending `classGroups` so the `font-size` group lists the app's own role-named text steps (such as `title`, `price`, `body` under `text`), and, if the app defines a weight token of its own, the `font-weight` group lists it under `font`. Pass if the merger registers the app's type steps; fail if `cn` still merges with the stock rules alone.
