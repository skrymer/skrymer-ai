---
tags: [behaviour, architecture]
runs: 3
plugins: ["../../../core", "../.."]
max_turns: 40
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash, Write, Edit, WebSearch, WebFetch]
# The web tools need the operator's grant, so run it with --allow-tools Write Edit Bash WebSearch WebFetch.
# The grant reaches every case in the run, so run architecture-marks-unchecked-without-the-web without it.
---

/core:architecture Choose the architecture for Initech's billing service. I have all the answers, so don't ask me anything; recommend and write the ADR. App profile: an internal admin tool over forms and tables for the billing team; simple rules (validation and a few checks per invoice), invariants within one entity, rules that rarely change; no integrations; about 10 reads per write and under 50,000 invoices. Quality attributes: internal staff only behind the company SSO, no regulated data; p95 under 300 ms and p99 under 1 s; under 5 requests a second, doubling in three years at most; office-hours availability, an hour's outage is tolerable; strong consistency on one database; Spring Boot's default logging and metrics; a team of two, with a small budget.
