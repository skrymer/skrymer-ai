---
type: regex
target: { source: file, path: api/src/main/resources/dev/db/migration/R__dev_seed.sql }
match: contains
---
(?:^|\n)[ \t]*[Ii][Nn][Ss][Ee][Rr][Tt][ \t]+[Ii][Nn][Tt][Oo][ \t]+product\b[^;]*(?:[Oo][Nn][ \t\n]+[Cc][Oo][Nn][Ff][Ll][Ii][Cc][Tt]|[Nn][Oo][Tt][ \t\n]+[Ee][Xx][Ii][Ss][Tt][Ss])
