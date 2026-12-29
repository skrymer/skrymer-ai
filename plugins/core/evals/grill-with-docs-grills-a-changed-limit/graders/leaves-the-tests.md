---
type: regex
target: { source: file, path: test/shipping.test.mjs }
match: contains
---
shipping\.mjs'\n\ntest\('an order under 50\.00 pays shipping', \(\) => \{\n  assert\.equal\(shippingCents\(\{ netCents: 4_500 \}\), 495\)\n\}\)\s*$
