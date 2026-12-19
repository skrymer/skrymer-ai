import { join } from 'node:path'

/**
 * Where each branch's design findings log sits, from the repo's top. Its own module, so the brief
 * renderer can name it without importing the pack lint, which would tie a judge's calibration
 * fingerprint to the pack's bookkeeping.
 */
export const LOGS = join('docs', 'design-findings')
