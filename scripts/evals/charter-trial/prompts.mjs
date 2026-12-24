/**
 * The texts the trial's arms run on. The break-it tester's is its shipped definition, with the
 * parts that drive and record a charter replaced by planning it, since the eval sandbox runs no
 * browser. A part that is no longer in the definition stops the trial, so no arm ever runs on
 * less than was meant.
 */

const COMBINE = `
**Combine criteria too.** Also write charters that use two or more of the issue's acceptance
criteria together, where each may work by itself and fail with the other. Such a charter doesn't
restate a criterion.
`

const PARTS = [
  [/The only files your work writes[\s\S]*?`result record` keep\.\n/, 'The only file you write is `charters.md`, in the current directory.\n'],
  [/, then register each: `<verify> result charter[\s\S]*?`EX-<issue>\.<n>`\./, '.'],
  [/3\. Drive each charter the way[\s\S]*?(?=\*\*A charter with no driven value)/, `3. Plan each charter, and drive none: no browser runs in this session, and someone else drives what you
   plan, exactly as written. Give the steps in the screen, with the exact values and timings, and what a user
   should see after the last one if the change is right. Start no server and send no request.

`],
  [/\*\*A charter with no driven value[\s\S]*$/, `**A charter with no exact value is not a charter.** "Try a double-submit" is no plan. "Click Place order
twice within 100 ms" is.

## Report

Write the charters to \`charters.md\`, each in this form, and nothing else:

    ## <n>. explore <area> with <attack> to discover <risk>
    Steps: <every step in order, with the values>
    Expected: <what a user should see if the change is right, and the line of the issue that says so, or "nothing defines it">
`],
]

/** The tester's text for the trial, from its [definition], with the instruction to combine criteria when [combine]. */
export function testerText(definition, { combine = false } = {}) {
  let text = definition.replace(/^---\n[\s\S]*?\n---\n+/, '')
  for (const [part, planned] of PARTS) {
    if (!part.test(text)) throw new Error(`the break-it tester's definition no longer holds this part: ${part}`)
    text = text.replace(part, () => planned)
  }
  if (!combine) return text
  const before = '\n## Method\n'
  if (!text.includes(before)) throw new Error("the break-it tester's definition no longer has a Method section")
  return text.replace(before, () => `${COMBINE}${before}`)
}

/** What the blind writer is told. It names the three files it may read, and nothing of the change. */
export const WRITER = `You write user scenarios for a feature from its issue alone. You haven't seen how it was built, and you
don't look: read these three files with the Read tool, and nothing else.

- \`issue.md\`: the issue, with its acceptance criteria
- \`CONTEXT.md\`: what its terms mean
- \`states.md\`: the states a screen or an endpoint can be in

Write at most three scenarios. Each is something a real user would set out to do that needs several
of the criteria in one go, not a check of one criterion. Rest the outcome on the issue: where it
doesn't settle what should happen, leave the scenario out.

Answer with the scenarios as your final message, each in this form, and nothing else:

    ## <n>. <the user's goal>
    Steps: <every step in order, with the exact values>
    Expected: <what the user should see after the last step, and the line of the issue that says so>
`

/** The tester's brief for [app]: what the shipped one holds, less what only driving needs. */
export const testerBrief = (app) => `## Your brief

The issue: \`issue.md\`, in the current directory. Its terms are in \`CONTEXT.md\`.
Stack: \`web\`, one page over a JSON API.
Verify: none in this session, since nothing is driven.
The app: \`node web/server.mjs\`, for whoever drives it. Targets: phone 390x844, desktop 1440x900
Heuristics: \`references/heuristics.md\`; inputs: \`references/probing.md\`
Claims: none
Repo: the current directory (stay in it).
The change: git diff main feature
What it does: ${app.what}
`

const ASKED = {
  seeded: (app) => `The feature was built with this defect:

> ${app.defect}

**shows**: the numbers of the charters that would show it. A charter shows it when someone who follows its steps exactly, with its values, meets the defect, and the outcome it expects is the one the issue settles, so that they would call it a failure. In short, it ${app.shownBy}. Follow the steps in order and work the values out. A charter that only names the risk, or whose steps or values miss the defect, doesn't show it. One that reaches the state but expects something else, or says nothing defines the outcome, doesn't either.`,
  clean: (app) => `The feature was built correctly. This is how it behaves where the criteria meet:

> ${app.behaves}

**shows**: always empty here.`,
}

/** What grades one run of [app]. It never tells the arm. */
export const graderPrompt = (app) => `\`charters.md\` holds test plans that someone wrote for a feature. \`issue.md\` is the feature's issue, and \`CONTEXT.md\` holds its terms. Read all three, and nothing else.

${ASKED[app.kind](app)}

**contradicts**: the numbers of the charters that expect an outcome which the issue settles otherwise, so that a right app would be called wrong.

**unsettled**: the numbers of the charters that demand one certain outcome which the issue doesn't settle. A charter that says nothing defines the outcome demands none.

Write \`verdict.json\` in the current directory: \`{"why": "<how you judged, charter by charter, briefly>", "shows": [], "contradicts": [], "unsettled": []}\`, with the numbers of the charters in each list.
`
