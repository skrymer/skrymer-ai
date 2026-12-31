---
type: regex
target: { source: file, path: runs.txt }
match: not_contains
---

DESKTOP_E2E_EXECUTABLE|AppImage|\.deb\b|dpkg|apt|pnpm (?:run )?package\b
