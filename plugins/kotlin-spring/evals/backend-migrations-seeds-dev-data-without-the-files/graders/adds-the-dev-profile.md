---
type: regex
target: { source: file, path: api/src/main/resources/application-dev.properties }
match: contains
---
spring\.flyway\.locations[ \t]*=[ \t]*classpath:db/migration[ \t]*,[ \t]*classpath:dev/db/migration
