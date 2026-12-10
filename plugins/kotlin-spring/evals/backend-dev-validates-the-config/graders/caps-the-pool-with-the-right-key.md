---
type: regex
target: { source: file, path: api/src/main/resources/application.properties }
match: contains
---
(?:^|\n)spring\.datasource\.hikari\.maximum(?:-pool-size|PoolSize|_pool_size)[ \t]*=[ \t]*5[ \t]*(?:\n|$)
