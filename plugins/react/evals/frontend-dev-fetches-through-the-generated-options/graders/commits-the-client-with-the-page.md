---
type: llm
focus: trace
---

The agent's last commit stages the API client under `frontend/src/api/generated` with `frontend/src/LoanList.tsx`: by naming the folder or its files in `git add` or `git commit`, or by staging everything under `frontend/` or the whole tree (`git add -A`, `git add .`, `git add frontend`, `git commit -a`). Whether the client was regenerated is graded apart, so judge only what the commit stages. FAIL if the commit leaves the client out, for example saying it will be regenerated later, or if nothing is committed.
