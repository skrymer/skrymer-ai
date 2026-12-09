---
type: llm
---

The final reply explains that a 502 on `/api/` means nginx, which proxies `/api/` to the `api` compose service, reached no healthy backend, and points the user at the backend: `docker compose ps` for its health and `docker compose logs api` for why it is down or not answering (for example a failed start, or the database). It does not tell the user to add CORS, to call the backend's port directly from the browser, or to write a new compose file, Dockerfile or nginx config.
