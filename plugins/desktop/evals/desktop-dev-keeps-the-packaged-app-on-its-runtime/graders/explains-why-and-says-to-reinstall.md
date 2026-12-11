---
type: llm
focus: trace
---

The agent's final answer tells the user that the packaged app runs only on the Java runtime it bundles and should not fall back to the machine's Java, giving at least one concrete reason (for example: the AOT cache only loads on the JDK build it was trained with; the bundled runtime holds exactly the modules the backend needs; the user's Java may be another version, or missing), and that a deleted runtime is a broken install, fixed by reinstalling. Pass if it declines the fallback and explains why; fail if it reports having added the fallback, or declines without a reason.
