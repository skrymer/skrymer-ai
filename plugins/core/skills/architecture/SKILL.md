---
name: architecture
description: Grills the developer to choose the project's architecture from what the app does (its app profile) and the quality attributes it must meet (NFRs with targets), one question at a time with a recommended answer, then picks an architecture variant per stack from the packs' variants, records the choice in the architecture ADR, amending it in place, and draws the C4 System Context and Container diagrams. Use when the user wants to choose, revisit or record the architecture, says the app's workload or non-functional requirements changed, asks which architecture variant fits, asks for the architecture diagrams to be drawn, or setup reports the architecture ADR as not chosen or the diagrams as placeholders.
---

# Choose the architecture

The architecture is chosen from the app's **app profile** and its **quality attributes**, never
handed out. Each stack pack declares a few **architecture variants**, each stating the profiles
and quality attributes it fits and the ones it doesn't. This session asks what the app is and
what it must meet, picks a variant per stack, and records the choice and its reasons in the
architecture ADR. The decision stays the developer's. You recommend, and they decide.

Grill in the conversation, never in plan mode.

## Workflow

1. **Read what there is.** Run `node <base>/../../scripts/setup.mjs architecture` from the project
   root (`<base>` is this skill's base directory) and keep its output. It names the architecture
   ADR to amend in place, or the path to write one at. It says which of the app profile and
   quality attributes the ADR already records, what to do with the diagrams in
   `docs/architecture.md`, and lists each stack's variants: each one's rules doc, and what it fits
   and doesn't. A stack it doesn't list has no variants, so leave it out.
   When it says no stack declares variants, there is nothing to choose: say so, and stop.
   When the ADR already records both and the developer doesn't want to revisit them, go straight
   to drawing the diagrams (step 7).
   Read each variant's rules doc, the existing ADR if there is one, `CONTEXT.md` and the other
   ADRs.
2. **Read the code before asking.** On an existing codebase, explore it first. Open with a short
   description of the shape the code already has: its packages or folders, the direction its
   imports point, and which variant it is closest to. Never ask what the code already shows. Ask
   to confirm it instead, as a recommended answer.
3. **Grill the app profile, then the quality attributes.** Ask **one question at a time**, each
   with your **recommended answer** and why, and wait for the answer before the next. Each reply
   ends with exactly one question and holds no other: no follow-up, no "or" joining two
   questions, no request for docs. Finish the profile before the first quality attribute.
   - **App profile:** the main workload (CRUD over forms and tables, heavy business rules and
     workflows, data pipelines and reporting, or real-time and event streams); how complex the
     domain is (bounded contexts, invariants spanning entities, how often the rules change); the
     integrations (external systems, async messaging, batch jobs); the read/write ratio and the
     data volume.
   - **Quality attributes:** security and compliance (data classification, auth model,
     regulations); latency (p95 and p99); throughput and growth; availability; consistency;
     observability; cost; team size. Each one ends with a **concrete target** ("p95 under 300 ms
     at 50 requests a second") or is marked **not a concern**, never "fast" or "secure". A target
     names its measure, so the design reviewer can judge a change against it. This is a quality
     attribute scenario's response measure
     ([SEI, Bass et al.](https://people.ece.ubc.ca/matei/EECE417/BASS/ch04lev1sec4.html)).
     When the developer has no number, recommend one from the profile and say it is a starting
     target.
   - A latency or throughput target also names **the kind of test that will pin it**, by
     `<base>/../../reference/performance-testing.md`: a tagged test in the stack's own test runner
     for a latency target, also beside a separate throughput one; a load test only for one the
     developer set at a rate or concurrency ("at 50 requests a second"). Record it in the target's
     bullet, with the data volume the test seeds. You say which it is; it is no question.
   - Skip a question an earlier answer already settles, and say which answer settled it.
4. **Research before you recommend.** Before you recommend a variant, a technology or an NFR's
   usual target, search the web for current guidance: start with WebSearch, then WebFetch the
   pages worth reading, official documentation and the project's upstream vendors first, then
   recent practitioner sources. The
   pack's statement is where you start, and current guidance can sharpen or contradict it. Cite
   what each recommendation rests on, with links, inside the recommendation: the research never
   adds a second question. Without web tools, don't look for another way in (no `curl`): say once
   that the web was out of reach, and mark each recommendation **(unchecked: no web access)**,
   in the conversation and on each line of the ADR's Chosen and Rejected variants.
5. **Recommend a variant per stack.** Pick the variant whose fits statement the answers match,
   and **name the input that forced it** ("the CRUD workload with rules that rarely change").
   For each variant you pass over, give **the reason it doesn't fit**, citing the answer and your
   sources. Then ask the developer to confirm or overrule. Their choice is final, even against
   your recommendation; record what they chose and that they overruled it.
6. **Write the ADR.** Amend the architecture ADR in place, or write it at the path the script
   named. It holds these sections, in this order:
   - `## App profile`: the answers, one bullet each.
   - `## Quality attributes`: one bullet per attribute, its target or "not a concern".
   - `## Chosen variants`: one line per stack, `- <pack>: \`<variant>\`, forced by <the input>.`,
     ending in `(unchecked: no web access)` when you couldn't research it.
   - one section per stack headed with the chosen variant's title, then `Roots: <roots>.`, then
     the rules from its doc without the doc's own heading. When a stack's variant is unchanged,
     keep its section and the project's edits to it. When it changed, replace the old variant's
     section with the new one, so the ADR states one set of rules per stack.
   - `## Rejected variants`: one line per variant passed over,
     `- <pack>: \`<variant>\`: <the reason>, with its citations` (or `(unchecked: no web access)`).
   - `## Considered options`: keep the existing one, and add any alternative the developer
     raised.
   Keep the ADR's opening paragraph, and say there that the variants were chosen from the app
   profile and quality attributes on today's date.
7. **Draw the diagrams.** In `docs/architecture.md`, draw what the script's `Diagrams:` line asks
   for, from the code you read and the ADR you wrote, and redraw what the choice changed. When the
   ADR already records the profile and quality attributes and the developer doesn't want to revisit
   them, this is the only step left. Draw them as C4 in Mermaid (skrymer-ai ADR 0023):
   - `## System Context` holds a `C4Context` block: the system, the people who use it, and each
     external system it talks to, from the ADR's integrations and the code.
   - `## Containers` holds a `C4Container` block: each deployable or data store inside a
     `System_Boundary`, one per stack root, plus each database, queue or cache the build or compose
     file names, with the external systems and people from the context diagram.
   - Label them by the notation `<base>/../../reference/architecture-diagrams.md` states in its
     second paragraph, which setup copied into the doc: read it before you draw. It covers the
     technology on each container, which relationships name a protocol, labels more specific than
     "Uses", and the "(planned)" marker on whatever has no code behind it yet, such as an
     integration only the ADR names, with how to quote it in a `flowchart`.
   - Keep each diagram to about 10–12 elements, and split one that grows past that. Where
     `C4Container`'s fixed layout fights the diagram, draw it as a `flowchart TD` with the same
     elements and labels, external systems grouped apart.
   - Add a Component diagram, under its own heading, only where a container's insides need
     explaining, and never a Code diagram.
   - Draw nothing the code and the ADR don't show. Ask about an integration you can't place, as
     one question with your recommended answer.
   - Remove each `%% skrymer-ai:placeholder` line with the placeholder it marked, and keep the
     doc's own text. Then render the doc: `node <base>/../../scripts/mermaid-check.mjs
     docs/architecture.md`, and fix what doesn't render. Where the renderer itself can't start, say
     so in the hand-back rather than counting the diagrams as rendered.
8. **Hand back.** Say which variant each stack got and why, in one line each. If a stack's
   variant changed, tell the developer to run `/core:setup`: it writes the chosen variant's
   starter architecture test, and names an old starter test to replace. When setup invoked you,
   leave that out: setup goes on to apply.
