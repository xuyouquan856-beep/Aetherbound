export const syncStateStatements = [
  `CREATE TABLE sync_device (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    device_id TEXT NOT NULL UNIQUE
  )`,
  `CREATE TABLE sync_outbox (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json))
  )`,
  `CREATE TABLE sync_cursors (
    device_id TEXT NOT NULL,
    log_month TEXT NOT NULL,
    line_count INTEGER NOT NULL CHECK (line_count >= 0),
    prefix_hash TEXT NOT NULL,
    byte_count INTEGER NOT NULL CHECK (byte_count >= 0),
    etag TEXT,
    PRIMARY KEY (device_id, log_month)
  ) WITHOUT ROWID`,
  `CREATE TABLE sync_entities (
    entity_key TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    local_projection_json TEXT CHECK (local_projection_json IS NULL OR json_valid(local_projection_json))
  ) WITHOUT ROWID`,
  `CREATE TABLE sync_deferred_ops (
    operation_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json))
  ) WITHOUT ROWID`,
  "CREATE INDEX book_sources_sync_hash_idx ON book_sources(full_content_hash) WHERE full_content_hash_algorithm = 'sha256'",
];
