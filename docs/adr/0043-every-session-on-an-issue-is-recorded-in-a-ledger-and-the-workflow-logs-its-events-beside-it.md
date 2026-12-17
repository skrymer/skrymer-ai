# Every session on an issue is recorded in a ledger, and the workflow logs its events beside it

The retro saw only the sign-off (#176): each judging agent's transcript, and the conductor's usage from its first agent's launch on, read from the session the sign-off's subagents sit under. One issue's **workflow instance** spans many sessions: shaping the issue, planning, red-green building, handoffs, compactions, resumes, then the sign-off. Most of its tokens and time go before the sign-off begins, in sessions that spawned no judging agent, so the retro couldn't judge how the workflow did on the issue (#329). And the workflow is still in development, so it should record what its own hooks and scripts did, not only what the model spent: which gates refused a write and why, which skills were injected, which checks ran and how they ended.

So two local records sit beside each other in the repo's common git dir, never committed: the **session ledger**, one file per issue naming every session that worked on it, and the **workflow event log**, one file per issue holding what core's hooks and scripts did. `transcript.mjs run --instance` reads both into the instance summary of the issue the branch names, and the sign-off sends it to the retro, whose efficiency job (#328) then covers the whole issue.

## What Claude Code gives a hook

- **Every hook gets `session_id`, `transcript_path` and `cwd`**, and SessionStart also gets `source`: `startup`, `resume`, `clear`, `compact`, or `fork` for a session forked from another ([hooks: common input fields, SessionStart input](https://code.claude.com/docs/en/hooks)). `cwd` follows Claude into a worktree, while `CLAUDE_PROJECT_DIR` stays where the session started (same page), so the hooks read the repo from `cwd`.
- **Session ids.** A hands-on test on Claude Code 2.1.72 found that startup and `/clear` each get a new session id and transcript, `/compact` keeps the id, and a resume continues the resumed session's id ([classmethod](https://dev.classmethod.jp/en/articles/claude-code-session-start-hook-verification/)). On this repo's machine, Claude Code 2.1.332 behaved the same for startup, `--resume` and `/compact`: one session id and one transcript path across all three, with SessionStart firing as `startup`, then `resume`, then `resume` and `compact`. Its transcripts hold one session id per file, and each compaction is a `system` line with subtype `compact_boundary` in that same file. So the ledger keys rows by session id and keeps every transcript path, and compactions are counted from the transcripts.
- **Stop fires on every turn's end and can't be matched** ([hooks: Stop](https://code.claude.com/docs/en/hooks)). **SessionEnd** fires on exit, `/clear` and an interactive `/resume`, with a shared budget of 1.5 seconds that a plugin hook's own timeout doesn't raise (same page), and not at all when the process is killed.
- **Subagent transcripts** sit in a `subagents/` folder named for the session: `<session>.jsonl` beside `<session>/subagents/agent-<agent_id>.jsonl` (SubagentStop's `agent_transcript_path`, same page). Each transcript line carries `timestamp` and `gitBranch`, and Claude Code logs a `system` line with subtype `turn_duration` and `durationMs` after each turn.
- **Scripts the model runs** get the session id as `CLAUDE_CODE_SESSION_ID` in the Bash tool's environment. It is set on 2.1.332, matches the hook input's `session_id`, and the env-vars reference doesn't list it yet ([report](https://claudeissues.com/issue/56879-docs-environment-variables-claude-code-session-id-not-documented-in-env-vars-ref)). An event logged without it records `session: null`.
- **Claude Code deletes old transcripts** after `cleanupPeriodDays`, and a session run on another machine has none here. So a session's transcript can be missing, and is reported as unavailable, never guessed.

## How a session knows its issue

**The issue is the number the branch's name starts with**, read from its last path segment, leading zeros dropped. The number either follows `issue-`, `issue_` or `gh-` (`feat/issue-42-cart-total`, `gh-42`, `issue-42`) or comes before a dash or underscore and a word (`42-cart-total`, `042-cart-total`). A branch that closes several issues names each, before the word (`328-329-retro`, `issue-41-42-cart`), and every session and event on it is recorded under each, so `run --issue` finds it under any of them. A number with no prefix and no word after it (`hotfix/1`, `release/2026-01`, `0-day`), a year-like number with no prefix (`2026-release`), and a bot's branch (`dependabot/…`, `renovate/…`, whose last segment is a version such as `3-x`) name no issue. A session on origin's default branch, on a branch naming no issue, or with a detached HEAD is recorded against no issue.

Options weighed:

- **The handoff.** `/core:handoff` writes its document to the OS temp dir, not the workspace, and only when asked, so most sessions have none to read.
- **The project config's tracker.** It names the tracker and its labels, not the issue being worked on.
- **A config setting for the current issue, or a branch pattern in the project config.** Each is a second place to keep in step with the branch, or a setting every project has to fill in. The workflow already works an issue on a branch of its own, and naming the branch for the issue is the common convention, so a fixed rule needs no setting.
- **The branch name**, chosen: read from git's own files, right in every worktree, and a number that is the issue on any tracker. A branch that doesn't follow the convention records nothing, which is the safe failure: no session is ever counted against the wrong issue. A default branch that would name one (`42-trunk`) is still not recorded.

## The session ledger

- **Where:** `<git common dir>/skrymer-ai/sessions/<issue>.tsv`. The common dir, not `--git-path`, so the main checkout's and every worktree's sessions of one issue meet in one file. Under `.git`, so it is never committed, as with the survivors file ([0010](0010-the-mutation-sweep-is-a-script-and-its-survivors-file-is-the-contract.md)).
- **Rows:** one per event, tab-separated, no header: `time  event  source  session-id  branch  transcript-path`. The event is `start` (its source as SessionStart gives it) or `stop` (source `-`). Tabs and newlines in a value become spaces, so a value can't split a row. A reader groups rows by session id and keeps every distinct transcript path.
- **Every start is a row**, so resumes and clears can be counted. **A Stop is a row only when the ledger lacks that session and transcript**, which records a session that switched onto the issue's branch after it started, without a row per turn.
- **Stop rather than SessionEnd:** SessionEnd's 1.5-second budget is shared, a plugin can't raise it, and it never fires for a killed session. Stop fires on the first turn on the new branch.
- **Fail open and fast:** the hook prints nothing (a SessionStart hook's stdout becomes the session's context) and exits 0 on any error. It runs no git: it reads the nearest `.git` up from the hook's `cwd` (a worktree's `.git` file names its git dir, whose `commondir` names the common one), that git dir's `HEAD`, and the common dir's `refs/remotes/origin/HEAD`, the default branch as `branch.mjs`'s `defaultBranch` reads it first. Without origin/HEAD, `defaultBranch` falls back to origin/main, whose name starts with no number, so the two agree on every branch that could name an issue. The same read serves every event, so a gate logging its decision adds a few file reads, never a process that could push it past its hook timeout, and the Stop hook adds nothing noticeable to a turn's end.

## The workflow event log

- **Where:** `<git common dir>/skrymer-ai/events/<issue>.jsonl`, by the same issue rule, so nothing is logged on the default branch and nothing is committed.
- **Who writes:** one helper, `logEvent(type, fields, { by, cwd, session, at })` in `plugins/core/scripts/events.mjs`. Any core hook or script, or another pack's, calls it. It makes the directory, appends one line, and drops the event on any error, so a failed write never changes what a hook answers. The PreToolUse gates are wrapped by `gated(name, main, onError)`, which records the decision from what the gate printed and leaves its output untouched. A gate's `main` returns true once it has judged a write, so a write it passes over (no project config, a file it doesn't gate) is not logged and the allow counts mean what the gate judged. `verify-common.mjs`'s `runAsScript` logs every verify command, whichever pack's script runs it.
- **Schema.** Every line is one JSON object with `at` (ISO time), `session` (the session id, or null), `issue`, `branch`, `by` (the hook or script that wrote it) and `type`, then the event's own fields:

  | type | by | fields |
  | --- | --- | --- |
  | `session-start` | session-ledger | `source`: startup, resume, clear, compact or fork |
  | `agent-start` | session-ledger | `agent` (its type), `agentId` |
  | `agent-end` | session-ledger | `agent`, `agentId`, `transcript` |
  | `gate` | tdd-gate, skill-gate, duplication-gate, migration-gate | `gate`, `decision` (allow, deny, or error when the gate threw), `reason` (a deny's message, or for an error the gate's own message or, when it printed none, the thrown error's; its first 500 characters), so an error is never logged without why. The gate still prints nothing of it, `file`, `agentId` when a subagent wrote, `ms` |
  | `skills-injected` | skill-injector | `skills`, `ms`. The prompt is never logged |
  | `sign-off-plan` | sign-off | `gates`, the selected gates in core's order |
  | `check` | sign-off | `stack`, `command`, `exit`, `ms` |
  | `brief` | brief | `agent`, `name` (`<agent>[-<label>]`, the round) |
  | `verify` | verify-result, verify-stack, verify-api, verify-browser, verify-app | `command`, `outcome` (ok when the command ends with exit code 0, stop, or failed: a crash or a non-zero `process.exitCode` such as an INCOMPLETE check's), `exit`, `why` (a stop's first line, 300 characters), `ms`. Never the arguments, which can carry a token, a password or a request body, nor a crash's message |
  | `preflight` | preflight, session-preflight | `mode` (sign-off or session), `outcome` (a sign-off's ready or stop, a session's ready or warn), `lacking` (each check that wasn't ready: a sign-off check's label, such as `desktop (desktop), verify`, or a session line's command, plugin or `core`), and for a sign-off `checks` (how many ran) and `ms`. Never a line's text, which can carry a path or a host |

  A reader skips a line that doesn't parse, and counts any other type under "other events", so a new emitter needs no reader change to show up.
- **The sign-off's steps are read from what they already run**, never from extra commands the conductor would have to send: the plan starts the sign-off, each brief starts a judging step and names its round, each judging agent's start and end come from SubagentStart and SubagentStop, and each check and verify command is its own event. So the record costs no tokens.

## What reads them

`transcript.mjs run --instance` (or `run --issue <n>`, for another issue) reads the ledger's sessions from their transcripts, leaving out a transcript's lines whose `gitBranch` names another issue or none. It takes a subagent only when its own first line's `gitBranch` names the issue or, when its lines name no branch, its session's line just before its launch did, so a session that switched to another branch and back doesn't count that branch's agents. It counts each line once across all of them, since a resumed or forked transcript, or a fork subagent's, copies earlier history: a line by its uuid, an API response by its message id, and a tool result by its call's id. Only lines with a uuid time a session: a bookkeeping line (a queue operation, a PR link, a file-history delta) has none, so a copied one can't be told from the session's own. So a copied test run, compaction or turn time is not counted twice, and a copied line's old timestamp doesn't stretch a session's wall time. One function, `measure`, counts the responses, tokens and tool results for both this summary and a sign-off run's per-agent usage, so the two agree. It prints:
- the totals: tokens (input, output, cache read, cache creation), turns, the span, the wall time (each session's own span, summed), and the active time (the turn durations Claude Code logs, summed);
- each session, with how it started, its compactions, tokens, wall and active time, and subagents;
- the phases: before the sign-off; the sign-off, from the first `feature-sign-off` Skill call or slash command; rework after leaving it; and the sign-off re-entered. The conductor leaves the sign-off when the user starts another skill, or, after a failed `sign-off.mjs check`, at the next prompt typed or skill started, and starting the sign-off again is its re-entry. A Skill call inside the sign-off is otherwise one of its gates;
- by the skill running: a skill holds its own span, from its Skill call or slash command to the next prompt the user types or the next skill. Only plugin skills (named `plugin:skill`) and user or project skills (a SKILL.md under `~/.claude/skills` or the project's `.claude/skills`) count; Claude Code's built-in commands and skills (`/clear`, `/model`, `/loop`, `code-review`) are no skill, so one early built-in can't claim the rest of a session;
- the biggest costs by agent and by tool call;
- the event log's summary: session starts, each gate's decisions with its deny reasons counted, the skills injected, the sign-off's plan, its checks with their exits, the briefs, each agent's start to end, the verify commands and their outcomes, and any other events.

A missing ledger, transcript or event log is printed as unavailable, with why. When a session's transcripts are only partly there, each missing one is named under it, and the header says how many of all the transcripts are missing and that every total leaves them out. The sign-off's retro step sends the output whole as the retro miner's `instance` slot.

## Consequences

- Sessions are recorded only from when a project's core includes this hook, and only on a branch named for its issue. Older work and other branches read as unavailable, with why.
- A session that worked on two issues' branches counts against each only for the turns on that branch, and its subagents only when they ran on it.
- Every gate pays a few file reads and one append per judged write for the log, no process.
- The ledger and the log grow without bound, one line per event, in the git dir. A clone that drops them loses only the history, never a gate.
- #330's preflight and #331 call `logEvent` and read the log. Their own types join the schema here.
