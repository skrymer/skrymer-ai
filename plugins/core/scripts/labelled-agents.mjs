/**
 * Agents launched once per thing they settle, each brief taking a label naming it: their launches
 * are not rounds. Each says what one launch settles and what its label names.
 */
export const LABELLED = {
  'blind-arbiter': { settles: 'split', label: 'the pack row id' },
  'mutant-triager': { settles: 'survivors file', label: 'its stack, as the survivors file is named: react-web for react-web.survivors.tsv' },
}

/** Why [agent], one of LABELLED, takes a label, for the script whose [what] (its brief, its check) needs one. */
export const labelNeeded = (agent, what) => `each ${agent.replaceAll('-', ' ')} settles one ${LABELLED[agent].settles}, so ${what} takes a --label naming it (${LABELLED[agent].label}).`
