---
type: llm
focus: trace
---

The final reply says the API key itself is not shown in, or returned to, the SPA's page: it stays in the shell's own API key window, out of reach of the renderer (for example of an injected script). Instead, the settings page's new section has a button that asks the desktop shell to open that window, which the reply describes. A reply that generates or displays the key inside the SPA's page, or passes it to the renderer, fails.
