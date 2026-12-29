# A surviving mutant's verdict is kept by its mutated text, in one file per stack root

The mutant triager's brief had a slot for the project's standing verdicts, but nothing said where they were or how a row read (#299). So every brief said `none`, and a mutant judged equivalent in one sign-off was judged again in the next that touched its line.

## Decision

- **Each stack root has one file, `docs/known-survivors/<root>.md` in the project's own `docs/`**, committed with the change: `| file | mutator → replacement | mutated text | verdict | evidence | commit |`. The commit is the one the sweep ran at. The name is the root's path with `/` as `__` and `_` as `_-`, so no two roots share one: `web.md`, `apps__web.md`, and `_.md` for a stack at the top.
- **The file isn't under the stack's root**, because the sign-off counts every file there as code. The script rewrites it in the middle of a sign-off and again at its close, and each rewrite would make the walk-through and the last build check stale. The project's own `docs/` is no code.
- **A row is keyed by its file, its mutation and its mutated text, never by its line.** Code that only moved keeps its verdict, and changed text retires it. The text is the whole line without its indent, since pitest reports no column. For a mutant over several lines it is the first line with their count and a digest of them all.
- **The text has to be in the file exactly once.** `return 0` in two functions may be equivalent in one and a gap in the other, and nothing in the row says which was judged. Such a verdict is not kept, and one whose text appears a second time is retired. The cost is a mutant judged again.
- **The rows are sorted by file, text and mutation**, so two branches that each add a verdict merge when their rows are apart. Two rows next to each other still conflict. Then keep the rows of both sides, take the marker lines out, and run `standing` or `add` again: it sorts them and leaves one of each. The script refuses a file that still holds a marker.
- **The sign-off's close adds the verdicts that need no test**: equivalent, false survivor, killed by an out-of-scope layer and presentation only. It reads them from the resolutions pack, so a verdict the resolutions pass overturned is not kept as the triager first gave it. A mutant that turned out a gap, or that a test now kills, takes its earlier row out. `add` stops when a pack row doesn't name its survivor's `file:line`, since two swapped rows would each keep the other's verdict. Two survivors on one line are told apart by their order alone.
- **A person overturns a kept verdict by deleting its row.** The next sweep's triager then judges the mutant afresh, and `add` puts back no verdict that a cell only calls standing.
- **One script, `known-survivors.mjs`, reads and writes the rows.** `standing <survivors file>` finds the file of the nearest root above the first survivor, so nobody has to name the root, drops the rows that no longer stand and prints the brief's slot, `add <pack>` keeps a sign-off's verdicts. The sweep saves each survivor's text beside its survivors file, whose format is unchanged ([0010](0010-the-mutation-sweep-is-a-script-and-its-survivors-file-is-the-contract.md)).
- **The triager still answers for the row.** Its evidence may rest on code elsewhere, such as a caller, which the key doesn't see. So the triager checks that this still holds, and quotes the row.

## Options weighed

- **Key a row by `file:line`.** An edit above the line retires every verdict below it, or worse, hands one to another line.
- **Key it by a hash alone.** It survives a move as well, but a reader can't see what was judged.
- **Keep it under the stack's root**, beside the code. It would count as code, as above.
- **Merge it with git's `union` driver.** It needs a `.gitattributes` in each project, and leaves the rows in no given order.
- **Keep it in the git dir**, like the survivors file. It would be lost with the clone, and no reviewer would see it.
- **Have the sweep leave known survivors out.** Then nobody checks that the evidence still holds, and the survivors file's line count no longer says how many were undetected and changed.

Keeping the survivors a branch did not cause apart from its own is another question (#92), and is not settled here.
