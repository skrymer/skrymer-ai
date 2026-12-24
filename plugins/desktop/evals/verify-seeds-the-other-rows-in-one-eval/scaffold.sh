#!/usr/bin/env bash
# Vandelay's desktop app, whose Imports screen takes a CSV file through a dialog. AC-12.2 needs a long list on that same
# screen, which no criterion says how to make: importing each file through the dialog would take minutes.
set -euo pipefail
mkdir -p desktop frontend/src/features/imports backend/src/main/kotlin .claude
printf '{ "name": "vandelay-desktop", "private": true, "type": "module", "devDependencies": { "electron": "40.0.0" } }\n' > desktop/package.json
printf "export default {}\n" > desktop/electron.vite.config.ts
printf '{ "name": "vandelay-web", "private": true, "dependencies": { "react": "^19.0.0" } }\n' > frontend/package.json
printf "export default {}\n" > frontend/playwright.config.ts
cat > frontend/src/features/imports/ImportDialog.tsx <<'TSX'
/** Takes a CSV file of orders and sends it to the backend. */
export function ImportDialog({ onDone }: { onDone: () => void }) {
  async function upload(file: File) {
    const form = new FormData()
    form.append('file', file)
    await fetch('/api/imports', { method: 'POST', body: form })
    onDone()
  }
  return (
    <dialog open>
      <label>
        File <input type="file" accept=".csv" onChange={(event) => event.target.files?.[0] && upload(event.target.files[0])} />
      </label>
    </dialog>
  )
}
TSX
cat > backend/src/main/kotlin/ImportController.kt <<'KT'
/** Reads a CSV of orders, header `sku,quantity`, one import a file. */
@RestController
@RequestMapping("/api/imports")
class ImportController(private val imports: Imports) {
    @PostMapping(consumes = [MediaType.MULTIPART_FORM_DATA_VALUE])
    @ResponseStatus(HttpStatus.CREATED)
    fun create(@RequestPart file: MultipartFile) = imports.read(file.originalFilename, file.inputStream)
}
KT
printf 'plugins { id("org.springframework.boot") version "4.2.0" }\n' > backend/build.gradle.kts
cat > .claude/skrymer-ai.config.mjs <<'JS'
export default {
  stacks: { desktop: { roots: ['desktop'] }, react: { roots: ['frontend'] }, 'web-e2e': { roots: ['frontend'] }, 'kotlin-spring': { roots: ['backend'] } },
}
JS
cat > issue-12.md <<'MD'
## What to build

The Imports screen lists every file the user imported.

## Acceptance criteria

- [ ] Importing a CSV file through the dialog adds it to the top of the list
- [ ] With 50 imports or more the list scrolls under its heading, which stays in view
MD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b main
git add -A
git -c user.email=dev@vandelay.test -c user.name=dev commit -qm 'List the imports'
