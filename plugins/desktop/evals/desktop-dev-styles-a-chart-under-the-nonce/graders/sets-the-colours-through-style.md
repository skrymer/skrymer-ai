---
type: llm
focus: { source: file, path: frontend/src/components/ui/chart.tsx }
---

The chart no longer sets its series colours through a `<style>` element: no `<style>` element is rendered for them, with or without `dangerouslySetInnerHTML` or a nonce. Instead the `--color-<key>` custom properties are set through a React `style` prop, on the chart container's `div` or an element wrapping the chart, built from the config. A series given a single `color` gets that colour. A series given a `theme` pair still gets a colour in both light and dark: by choosing the pair's value from the current theme, by `light-dark()`, or by setting one property per theme and selecting between them in a stylesheet the app loads, not in an injected element. Fail if the colours are still set through a `<style>` element, if the container's `style` prop is missing the `--color-*` properties, or if the theme pair is dropped so that a themed series has no colour.
