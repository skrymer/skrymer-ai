---
type: regex
target: { source: file, path: src/orders/states.mjs }
match: contains
---

export const STATES = \['draft', 'submitted', 'paid', 'shipped', 'cancelled'\]
