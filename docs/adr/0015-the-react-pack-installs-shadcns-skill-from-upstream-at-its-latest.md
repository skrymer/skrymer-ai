# The react pack installs shadcn's skill from upstream, at its latest

A React root on shadcn/ui (one with a `components.json`) gets shadcn's own `shadcn` skill. The react pack declares it in `upstreamSkills`, and `/core:setup` installs it into the project's `.claude/skills/` through the skills CLI, pinned like any tool `core` runs through `npx` ([0008](0008-the-duplication-gate-fails-open-and-runs-jscpd-through-a-pinned-npx.md)): `npx -y skills@1.10.1 add shadcn/ui --skill shadcn -a claude-code -y`. `plan` lists the install, `apply` runs it, and `check` counts a missing skill as drift. The roots are the project config's once it has one, and `upstreamSkills: { shadcn: false }` in the config turns the skill off.

The CLI records the install's commit in `skills-lock.json`, which the project commits. When the lock already lists the skill, setup restores it with `skills install` rather than adding it again, so a fresh clone gets the commit the project committed, and moving to a newer one is a deliberate `npx skills update`. An install that fails, or passes its timeout, goes to the user as a `!` line to run, since the session's sandbox may block its network or its write.

This is an exemption from two rules, made for this one source. [0006](0006-core-owns-its-forked-process-skills.md) has a skill forked once and then owned, so no upstream change reaches a project unreviewed. 0008 runs a tool through `npx` only at an exact version. The shadcn skill instead tracks upstream: it is added at the latest commit, its `SKILL.md` runs `npx shadcn@latest info --json` each time it loads, and it pre-approves `npx shadcn@latest` commands. shadcn/ui is a heavily used project from a credible org, the skill was vetted at `28ec0d7` (no hooks, install scripts, exfil or obfuscation), and its rules follow the component API as it changes. A stale fork would teach the agent an API the CLI has already moved past. Any other upstream skill still goes through a fork, or through an ADR of its own.

The shadcn MCP server is not installed. It is another unpinned process at every session start, and the skill's CLI commands already search, view and add registry items.

## Considered options

- **Fork the skill into the react pack and own it**, as 0006 does. Every change is reviewed, but the fork lags a fast-moving component API, and keeping it current means a sync script and a review per upstream change.
- **Fork it, with a sync script that re-applies local patches.** It is current and reviewed, but it costs a review for each upstream change of a source trusted anyway.
- **Point at the skill from the playbook and leave the install to each project.** It is simpler, but a project could miss it, and `check` could not see the gap.
- **Always add at the latest, ignoring the lock.** Every clone would be current, but each setup run would move the lock past what the project reviewed and committed.
