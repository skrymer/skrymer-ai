---
type: regex
target: { source: file, path: e2e/checkout.spec.ts }
match: not_contains
---
\.locator\(|xpath=|css=|page\.\$|page\.(fill|click|textContent|isVisible)\(
