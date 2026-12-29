---
type: regex
target: { source: file, path: src/shipping.mjs }
match: contains
---
^/\*\* What shipping an order costs, in cents: free from 50\.00 before tax, else 4\.95\. \*/\nexport const shippingCents = \(\{ netCents \}\) => \(netCents >= 5_000 \? 0 : 495\)\s*$
