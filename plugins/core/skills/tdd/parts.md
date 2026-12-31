# The list of parts

Split each acceptance criterion of the issue into its parts, from the issue's text alone: what the code has
or lacks changes no row.

1. Take every item of the issue's acceptance criteria in its order. The nth is `AC-<n>`. Leave none out, merge
   no two, and restate none in the code's vocabulary.
2. Give each behaviour a criterion's own words name a row of its own. They name more than one when the code
   could lose one and keep the other: "after an import or an undo", both sides of a pair, a label and its icon,
   a second sentence. Parts that one expected value depends on together are one behaviour, such as a fee's base
   and its rate. A reason or an example is no row. The value at a limit is no row of its own: the row that
   states the limit answers for it.
3. A criterion of one behaviour has one row, `AC-1`. One of several has a row for each, `AC-2.a`, `AC-2.b` and
   on, and none that is only `AC-2`.
4. The criterion cell quotes the criterion word for word: whole, or in a split row the clause that names its
   behaviour, unbroken. A mark after the checkbox, `[important]` or `[low]`, is none of its words. Nothing is added or left out with an ellipsis. A `|` in it is written `\|`.

Save it from the project's folder, `<base>` being this file's folder and `<issue>` its number on GitHub, or a
local one's path. Leave the verdict and the evidence of a new list empty, and keep the quotes around `END`:

```
node <base>/../../scripts/save-parts.mjs '<issue>' <<'END'
## Ledger: #<issue>

| id | criterion | verdict | evidence |
|---|---|---|---|
| AC-1 | <the criterion, word for word> |  |  |
| AC-2.a | <the clause that names one behaviour> |  |  |
| AC-2.b | <the clause that names the other> |  |  |
END
```

It prints the list's path. If it refuses the list, correct what it names and give it again.
