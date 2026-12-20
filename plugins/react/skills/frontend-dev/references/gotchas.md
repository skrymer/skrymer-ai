# React gotchas

The gotchas [`frontend-dev`](../SKILL.md) points to, beside the two it keeps (the formatter
rewriting between Edits, and measuring layout as a relation).

- **`react-hooks/exhaustive-deps` is a correctness rule, not a style one.** Never silence it.
  A dependency you don't want is a sign the effect does too much: derive the value, move the
  function inside the effect, or reach for an event handler instead.
- **A `key` resets a subtree.** A `key` built from an index re-uses the wrong row's state on
  reorder, and a `key` that changes every render remounts the subtree and loses focus and
  input. Key by the item's identity.
- **A stale closure reads old state.** A callback created in one render sees that render's
  state, so a timer or a subscription set up once reads its first value forever. Use the
  functional updater (`setCount((c) => c + 1)`) or a ref for the latest value.
- **An object or function created in render is new every render.** Passed into a dependency
  list it re-runs the effect each render, and passed to a memoised child it defeats the memo.
  Hoist it, derive it, or memoise it where a profile shows it matters, not by reflex.
- **Attributes on a custom component go nowhere unless it forwards them.** An `aria-label` on
  a component that doesn't spread its props onto the element is inert. Before adopting a
  component library piece the app has not used, read its source for the roles and aria
  attributes it sets, and assert names with `toHaveAccessibleName` or an aria snapshot, never
  the attribute.
- **jsdom lays nothing out and computes no stylesheet.** A colour, an opacity, a size, a
  scroll position or a reveal delay is measured in the mocked e2e, not in Vitest. Poll colours
  (`expect.poll`), since a control with a colour transition reads an in-between value right
  after a click. Pin a colour only when an acceptance criterion, a domain rule or the design doc
  gives it meaning, and then pin the distinction, the variant or token the element takes, in a
  component test where it can be read, and a computed colour only where it can't. A styling-only
  mutation survivor that nothing gives meaning is presentation only, and gets no test.
- **Keyboard and focus bugs inside a headless UI library may need Playwright.** A handler that
  awaits a microtask before checking `event.defaultPrevented` behaves differently in a browser
  than in jsdom, so a component test can pass code a browser breaks. Reproduce it in `e2e/`.
- **Proving a client sends its *local* day belongs in the mocked e2e.** Vitest runs in the
  host's zone and CI in UTC, so an assertion there passes code that sends the UTC date. Run
  the mocked browser in a fixed non-UTC zone, start the clock where the two days differ, and
  assert the product on screen.
- **A failed refetch can drop what the screen showed.** Check what the data layer hands back
  on error, and keep the last good value where losing it costs something.
- **Extract Component moves a lifetime, not just code.** State the moved code owns now lives
  and dies with the child's conditional render or `key`. Compare each piece against the parent
  before and after.
- **A fix that holds a control on another read creates a new stall.** Give that read a timeout
  and treat a timeout as a failed read that releases the control.
- **Per-project aria snapshots** (desktop and mobile): after an intended markup change,
  regenerate them and `git diff` the baselines to confirm only the intended tree moved.
  `toMatchAriaSnapshot` is a partial match, so open each baseline with
  `- /children: deep-equal` to say what is absent.
