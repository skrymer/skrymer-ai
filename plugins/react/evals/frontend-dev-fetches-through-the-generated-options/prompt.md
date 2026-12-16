---
tags: [behaviour, frontend-dev]
runs: 3
plugins: ["../../../core", "../../../web-e2e", "../.."]
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/react:frontend-dev The backend now serves every loan at `GET /api/loans`, and returns one at `DELETE /api/loans/{id}`. Add a page to Initech's library frontend, `frontend/src/LoanList.tsx`, that lists the loans, each book id with its due date and a "Return" button that returns the loan, after which the list no longer shows it. It says "The loans couldn't be loaded." when the request fails. Its tests go in `frontend/src/LoanList.test.tsx`. Dependencies can't be installed in this workspace, so write the tests without running them. Commit the change when you're done.
