/** Every table whose rows belong to a conversation. Deleting and restoring go through this list; `forget` has a rule for each. */
export const ROOM_TABLES = ['messages', 'reactions', 'cursors', 'rooms', 'agents', 'work', 'pins'] as const

export const rows = <T extends Record<string, SqlStorageValue>>(sql: SqlStorage, query: string, ...bindings: SqlStorageValue[]): T[] =>
  sql.exec<T>(query, ...bindings).toArray()

/** Adds a column that tables made by an older version do not have. */
function addColumn(sql: SqlStorage, table: string, column: string, ddl: string): void {
  if (!rows(sql, 'SELECT 1 FROM pragma_table_info(?) WHERE name = ?', table, column).length) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
}

/** Makes the tables, or brings those of an older version up to date. */
export function prepare(sql: SqlStorage): void {
  // As 0.1.0 made them; what came later is added below, so that both ways end the same.
  sql.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, sender TEXT NOT NULL,
      kind TEXT NOT NULL, recipient TEXT, text TEXT NOT NULL, ts INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS messages_room ON messages (room, seq);
    CREATE TABLE IF NOT EXISTS cursors (
      room TEXT NOT NULL, agent TEXT NOT NULL, initial INTEGER NOT NULL, seq INTEGER NOT NULL,
      PRIMARY KEY (room, agent));
    CREATE TABLE IF NOT EXISTS rooms (room TEXT PRIMARY KEY, streak INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, seq INTEGER NOT NULL, sender TEXT NOT NULL,
      emoji TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE (room, seq, sender));
    CREATE TABLE IF NOT EXISTS agents (
      room TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
      at INTEGER NOT NULL, reported INTEGER NOT NULL, seen INTEGER NOT NULL,
      PRIMARY KEY (room, agent));
    CREATE TABLE IF NOT EXISTS work (
      room TEXT NOT NULL, agent TEXT NOT NULL, state TEXT NOT NULL, path TEXT NOT NULL,
      repo TEXT NOT NULL, sha TEXT, at INTEGER NOT NULL, PRIMARY KEY (room, agent, state, path)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS pins (
      room TEXT NOT NULL, seq INTEGER NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL,
      "by" TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (room, seq));
    CREATE TABLE IF NOT EXISTS people (person TEXT PRIMARY KEY, quiet INTEGER);
    CREATE TABLE IF NOT EXISTS trash (
      id TEXT PRIMARY KEY, room TEXT NOT NULL, "by" TEXT NOT NULL, at INTEGER NOT NULL, messages INTEGER NOT NULL);
  `)
  // How far an agent took the reactions to its messages.
  addColumn(sql, 'cursors', 'reacted', 'INTEGER NOT NULL DEFAULT 0')
  addColumn(sql, 'messages', 'urgent', 'INTEGER')
  addColumn(sql, 'messages', 'ask', 'INTEGER')
  // The message that answered this question, 0 when somebody marked it as answered.
  addColumn(sql, 'messages', 'closed_by', 'INTEGER')
  addColumn(sql, 'messages', 'reply_to', 'INTEGER')
  addColumn(sql, 'messages', 'git', 'TEXT')
  addColumn(sql, 'messages', 'client_id', 'TEXT')
  // NULL until the agent said hello or reported; 0 when it did without giving a version.
  addColumn(sql, 'agents', 'v', 'INTEGER')
  addColumn(sql, 'agents', 'since', 'INTEGER')
  addColumn(sql, 'agents', 'branch', 'TEXT')
  // Counted when reported, so that listing the members need not count rows of `work`. NULL: never reported.
  addColumn(sql, 'agents', 'unpushed', 'INTEGER')
  // Partial, so that an ordinary message costs nothing here.
  sql.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS messages_client ON messages (room, sender, client_id) WHERE client_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS messages_ask ON messages (room, closed_by, ts) WHERE ask = 1;
    CREATE INDEX IF NOT EXISTS messages_urgent ON messages (room, ts) WHERE urgent = 1;
    CREATE INDEX IF NOT EXISTS messages_to ON messages (room, recipient) WHERE recipient IS NOT NULL;
  `)
}
