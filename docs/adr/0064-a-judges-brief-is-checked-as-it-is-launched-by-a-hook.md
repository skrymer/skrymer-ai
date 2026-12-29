# A judge's brief is checked as it is launched, by a hook

The sign-off holds every judge to the brief the renderer saved for it, word for word ([0014](0014-scripts-do-the-sign-offs-bookkeeping-and-agents-its-judging.md)). The check read the judge's transcript, so it came after the judge had run. A conductor that sent a pointer ("Your brief is the file …") or a retyped brief learned of it once the run was spent, sometimes a whole batch later (#313).

**So core refuses the launch.** A `PreToolUse` hook on the `Agent` tool, `judge-brief-guard.mjs`, denies a launch of `core:<agent>` while a sign-off runs when its prompt is no brief saved for that agent. Final newlines aside, as the transcript check has it, and by the same code (`rendered-briefs.mjs`), so the two can't disagree. The refusal names the renderer and says that a path to the brief is not the brief.

- **A running sign-off is one whose plan is saved and not over**, in the checkout the session works in. That holds in a session that took up a handed-off sign-off, where the transcript shows no start.
- **Everything else goes through, with nothing printed**: an agent with no brief template, any launch with no sign-off running, and an agent a judge spawns inside its own run, which is that judge's to answer for.
- **It fails open.** Input or a repo it can't read is said on stderr. The transcript checks stay, as each judge returns and before the resolutions pass, so an unchecked launch is still caught. They also see what a launch can't show: that the agent handed back, and where it ran.

## Considered options

- **A `SubagentStop` hook that runs the transcript check.** Its decision and its added context go to the subagent, which then keeps running, and not to the conductor, who has to launch it again. By then the run is spent too.
- **Accept a pointer whose file is the rendered brief.** Nothing at launch shows the agent will read the file, or read all of it. A long brief is handled by giving its large inputs as paths.
- **Replace the prompt with the saved brief.** The hook can rewrite a tool's input, but it would have to guess which label the conductor meant, and the conductor would go on believing it sent something else.
- **Leave it to the skill's text.** The text already said so when this happened.

## Sources

Read on 2026-12-29:

- [Claude Code hooks, PreToolUse decision control](https://code.claude.com/docs/en/hooks#pretooluse-decision-control): `"deny"` prevents the call and its reason is shown to Claude. The `Agent` tool's input holds `prompt` and `subagent_type`, and the payload has an `agent_id` when the hook fires inside a subagent.
- [Claude Code hooks, SubagentStop](https://code.claude.com/docs/en/hooks#subagentstop)
