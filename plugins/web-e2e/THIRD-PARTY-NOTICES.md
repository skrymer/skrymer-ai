# Third-party notices

The `playwright-best-practices` skill in `skills/` was copied from [currents-dev/playwright-best-practices-skill](https://github.com/currents-dev/playwright-best-practices-skill) (version 1.1, upstream commit `ef329e7`). Upstream's repository tooling (`.github/` and `.agnix.toml`, its CI validation of the skill) is left out. Three changes are made to the skill itself, and nothing else: seven links between its reference files are corrected to point across directories; its `SKILL.md` frontmatter sets `disable-model-invocation: true`, so the model never loads it on its own and its description stays out of context ([Claude Code skills](https://code.claude.com/docs/en/skills), *Control who invokes a skill*); and its `SKILL.md` body is kept under the characters Claude Code re-attaches whole after a compaction ([skill content lifecycle](https://code.claude.com/docs/en/skills#skill-content-lifecycle)): the *Test Validation Loop* moves to the top, the activity tables drop their column padding, and the *Quick Decision Tree* moves to `references/decision-tree.md`, linked from where it stood. The pack's `e2e-testing` playbook holds the workflow's rules and links into its reference files, which it overrides where they differ (skrymer-ai ADR 0055). It is used under the MIT License below, which also ships as the skill's own `LICENSE.md`. An upstream release reaches projects only when it is copied in again deliberately, leaving the tooling out and re-applying the same three changes.

```
Copyright © 2026 Currents Software Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

```
