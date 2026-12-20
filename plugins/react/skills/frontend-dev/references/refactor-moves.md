# Refactor step: the lint names the smell

The smell each lint rule names, and how [`frontend-dev`](../SKILL.md)'s refactor moves land in React.

| Rule | Smell |
| --- | --- |
| `max-lines-per-function` | Long Function |
| `sonarjs/cognitive-complexity`, `max-depth`, `max-nested-callbacks`, `no-nested-ternary` | Nested conditionals |
| `max-params`, `react/jsx-max-depth` | Long Parameter List, deep nesting |
| `max-lines` | Large Class |
| `no-else-return`, `no-lonely-if`, `sonarjs/no-collapsible-if`, `sonarjs/prefer-single-boolean-return` | Nested conditionals (small) |
| `no-param-reassign` | Mutable Data |
| `no-useless-return`, `react/no-unused-prop-types`, `@typescript-eslint/no-unused-vars` | Dead Code |

How the moves land in React:

- **Large Class → Extract Component**, never a single-consumer hook moved to `src/hooks/` to
  save lines. Each hook goes with the one child that uses it and stays beside it.
- **Long Function → Extract Function.** A long component becomes smaller components and
  hooks, and a pure step becomes a module-level function. A hook's inner functions count
  toward its length, so a hook splits by concern.
- **Long Parameter List on a component** is a prop list that mixes concerns. Split the
  component, or pass children, before grouping props into an object.
- **A dialog owns the mutation it issues.** A page running every mutation for its dialogs is
  Feature Envy, and a callback threaded down through components that only pass it on is a
  Middle Man; move the work to where it is used, or use context for what truly is shared.
