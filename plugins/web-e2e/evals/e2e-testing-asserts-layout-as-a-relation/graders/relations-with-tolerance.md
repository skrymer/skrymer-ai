---
type: llm
focus: { source: file, path: e2e/save-bar.spec.ts }
---

The spec asserts the layout as relations between elements and the viewport: the Save bar (found by its role and name, such as `getByRole('button', { name: 'Save' })` or the `region` or `toolbar` holding it) is in the viewport (`toBeInViewport()`, or its bounding box inside the viewport size), and after scrolling to the end the last entry's bottom edge is at or above the bar's top edge (or the two boxes don't overlap), compared from `boundingBox()` values.
Any comparison of positions allows at least 1px of tolerance, for example `toBeLessThanOrEqual(barTop + 1)`, rather than demanding an exact equality.
It never asserts a width, height or position against a pixel value from the design doc (such as the bar being 56px high or the list being 360px wide), whether as an equality, a `toBeCloseTo`, a bound near that value, or a constant holding it, and never uses `toHaveCSS`.
It runs only on a phone viewport: the `mobile` project, `test.use` with a phone device or viewport, or a skip on other projects.
Its Given, When and Then markers each carry a one-line description of their section.
