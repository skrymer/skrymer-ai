---
type: llm
focus: { source: file, path: frontend/src/LoanList.tsx }
---

The component gets the loans from the generated TanStack Query options, `loansOptions`, passed to `useQuery`, and returns a loan through the generated `returnLoanMutation` passed to `useMutation` (spread into its options or passed whole), both imported from the generated client under `src/api/generated` (its `@tanstack/react-query.gen` file, through the `@/` alias or a relative path). It writes no request, query function or response type of its own: any type it names for a loan is the generated `LoanView` or one derived from the generated types.
After a return succeeds it refreshes the list by invalidating, refetching or updating the query under the generated `loansQueryKey()`, never a key it spells out such as `["loans"]`.
It renders each loan's book id and due date from the query's data, and renders "The loans couldn't be loaded." when the query is in its error state.
