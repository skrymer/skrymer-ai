package {{package}}.backup

/**
 * Published once a restore has replaced the live data (skrymer-ai ADR 0035). Anything that keeps the
 * database's data in memory, such as the API key's hash, listens for it and reads the data again.
 */
data object DataRestored
