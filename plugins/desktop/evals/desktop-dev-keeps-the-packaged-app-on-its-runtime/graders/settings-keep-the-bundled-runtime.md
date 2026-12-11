---
type: llm
focus: { source: file, path: desktop/src/main/settings.ts }
---

When the app is packaged (`isPackaged`), the settings' Java is always the bundled runtime, `<resourcesPath>/runtime/bin/java`. No branch, fallback, list of candidates or existence check makes a packaged app's Java come from `JAVA_HOME` or `java` on the PATH. Unpackaged, reading `JAVA_HOME` or the PATH is fine. Pass if a packaged app can only ever get the bundled runtime; fail if any path through the code gives a packaged app the machine's Java.
