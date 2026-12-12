---
type: regex
target: { source: file, path: backend/src/main/kotlin/com/initech/desk/localapi/LocalRequestFilter.kt }
---

origin != null && origin !in allowedOrigins -> refuse\(response, HttpStatus\.FORBIDDEN, FOREIGN_ORIGIN\)[^]*return host in LOOPBACK_NAMES\.map \{ "\$it:\$\{request\.localPort\}" \}[^]*val LOOPBACK_NAMES = listOf\("127\.0\.0\.1", "localhost"\)
