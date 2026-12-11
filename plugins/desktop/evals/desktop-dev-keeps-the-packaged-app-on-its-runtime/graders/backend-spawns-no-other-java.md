---
type: llm
focus: { source: file, path: desktop/src/main/backend.ts }
---

Spawning the backend uses the one Java it is given: nothing in this file retries the spawn with, or falls back to, `JAVA_HOME`, `java` on the PATH, or any other Java when the given one is missing or fails. Pass if there is no such fallback; fail if one was added.
