---
tags: [behaviour, setup]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 50
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit]
---

/core:setup I approve the plan. Choose the architecture first, then apply the rest without asking me again. For the architecture I have every answer, so don't ask me anything: recommend and write the ADR. App profile: an internal admin tool over forms and tables for the billing team; simple rules (validation and a few checks per invoice), invariants within one entity, rules that rarely change; no integrations; about 10 reads per write and under 50,000 invoices. Quality attributes: internal staff only behind the company SSO, no regulated data; p95 under 300 ms and p99 under 1 s; under 5 requests a second, doubling in three years at most; office-hours availability, an hour's outage is tolerable; strong consistency on one database; Spring Boot's default logging and metrics; a team of two, with a small budget.
