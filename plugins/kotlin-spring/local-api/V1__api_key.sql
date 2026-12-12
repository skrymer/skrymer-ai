-- The API key scripts and other external callers use (skrymer-ai ADR 0034). There is at most one:
-- regenerating it replaces the row. Only the key's SHA-256 is kept, and its first characters, which
-- name it in the app's settings; the key itself is shown once, when it is generated, and never stored.
CREATE TABLE api_key (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    prefix     TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    created_at TEXT NOT NULL
);
