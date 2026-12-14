---
tags: [behaviour, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:frontend-dev Build Initech's pricing page in `src/PricingPage.tsx` and render it from `src/App.tsx` in place of the starter content. It has a page heading and a one-line intro, then three plan cards (Starter, Team and Enterprise), each with the plan's name, its monthly price, a one-line description, a list of features and a "Choose plan" button. The Team card is marked "Most popular". Dependencies can't be installed in this workspace, so write the code and its tests without running them.
