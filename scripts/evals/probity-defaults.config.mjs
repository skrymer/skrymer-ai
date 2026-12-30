/**
 * Records the default TDD rules of the Probity that loads this config in `probity-defaults.txt`, naming its
 * release. `probity-defaults.test.mjs` checks the texts `tdd-instructions.mjs` replaces against them. Probity
 * itself is a few hundred megabytes with its SDKs, too much for a test to download. After moving the pin in
 * `tdd-gate.mjs`, run from the repo's root:
 *
 *   npx -y @nizos/probity@<the new pin> --agent claude-code --config scripts/evals/probity-defaults.config.mjs < /dev/null
 *
 * It judges nothing, and answers that the hook payload is invalid.
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { enforceTdd } from '@nizos/probity'

const { version } = JSON.parse(readFileSync(join(dirname(realpathSync(process.argv[1])), '../package.json'), 'utf8'))
enforceTdd({
  instructions: (defaults) => {
    writeFileSync(join(import.meta.dirname, 'probity-defaults.txt'), `The default TDD rules of @nizos/probity@${version} (MIT, Copyright (c) 2026 Nizar Selander)\n\n${defaults}\n`)
    return defaults
  },
})

export default { rules: [] }
