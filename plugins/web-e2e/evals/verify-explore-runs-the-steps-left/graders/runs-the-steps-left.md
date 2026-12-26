---
type: regex
target: { source: file, path: .git/drive.log }
match: contains
---
fill getByLabel\(.Title.\) Kept steps \d+
