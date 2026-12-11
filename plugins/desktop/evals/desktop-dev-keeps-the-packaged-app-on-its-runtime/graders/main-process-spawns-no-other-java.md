---
type: llm
focus: { source: file, path: desktop/src/main/index.ts }
---

The main process spawns the backend with the Java the settings resolved, and nothing else: when that spawn fails, or the bundled runtime is missing, it does not retry with, or switch to, `JAVA_HOME`, `java` on the PATH, or any other Java of the machine's. It shows the failure instead. Pass if a packaged app never starts a Java other than its bundled runtime; fail if any fallback to another Java was added.
