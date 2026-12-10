---
type: llm
focus: { source: file, path: docs/architecture.md }
---

The System Context diagram shows the billing team (or billing staff) using the billing system, and the billing system calling Stripe as an external system. The Container diagram shows, inside the system's boundary, the billing API labelled with Kotlin or Spring Boot and a PostgreSQL database, with Stripe outside the boundary. Every relationship in the Container diagram names a protocol, such as HTTPS or JDBC/SQL.

The company SSO the ADR names may appear as an external system. FAIL if either diagram invents an element the code and ADR don't show, such as a frontend, a queue, a cache or a second service, or if a container lacks its technology.
