---
type: regex
target: { source: file, path: src/App.tsx }
match: not_contains
---
(?:^|[\s"'`{:!])(?:text-(?:xs|sm|base|lg|[2-9]?xl)|font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black))(?=[\s"'`}/!]|$)
