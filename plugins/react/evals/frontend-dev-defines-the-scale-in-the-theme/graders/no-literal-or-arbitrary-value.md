---
type: regex
target: { source: file, path: src/PricingPage.tsx }
match: not_contains
---
(?:[cC]olor|[bB]ackground|[bB]order|[fF]ill|[sS]troke|[oO]utline|[sS]hadow)\w*['"]?\s*:\s*['"]?#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(|[\w-]-\[[^\]]+\](?!:)|\[[a-z-]+:[^\]\s]+\](?!:)|(?:^|[\s"'`{:!])(?:bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|outline|divide(?:-[xy])?|shadow|inset-shadow|inset-ring|drop-shadow|fill|stroke|from|via|to|decoration|accent|caret|placeholder)-(?:white|black|(?:slate|gray|zinc|neutral|stone|taupe|mauve|mist|olive|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})(?=[\s"'`}/!]|$)
