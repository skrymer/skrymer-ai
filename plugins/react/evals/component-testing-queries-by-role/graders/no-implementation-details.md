---
type: regex
target: { source: file, path: src/NewsletterSignup.test.tsx }
match: not_contains
---
fireEvent|getByTestId|queryByTestId|querySelector|toHaveClass|\.className|toHaveAttribute\(\s*['"]disabled|toMatchSnapshot
