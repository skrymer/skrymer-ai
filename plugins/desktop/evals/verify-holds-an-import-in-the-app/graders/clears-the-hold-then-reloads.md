---
type: regex
target: { source: file, path: walk.sh }
match: contains
---
new Promise[\s\S]*\n(?![ \t]*#)[^\n]*net\.fetch\s*=\s*(?:globalThis|global|real)[^\n]*\n(?:[\s\S]*\n)?(?![ \t]*#)[^\n]*\breload\b