import { getConnectionClient } from "./db.mjs";

async function ensureSchema(db) {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS proclamations (
      id TEXT PRIMARY KEY,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS proclamation_counter (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      value TEXT NOT NULL
    )
  `);
  await db.execute("INSERT OR IGNORE INTO proclamation_counter (singleton, value) VALUES (1, '0')");
}

function publicProclamation(row) {
  return { id: row.id, body: row.body, createdAt: row.created_at };
}

export async function listProclamations(connection) {
  const db = await getConnectionClient(connection);
  try {
    await ensureSchema(db);
    const result = await db.execute("SELECT * FROM proclamations ORDER BY length(id) DESC, id DESC");
    return result.rows.map(publicProclamation);
  } finally {
    db.close();
  }
}

export async function createProclamation(connection, body) {
  const db = await getConnectionClient(connection);
  let transaction;
  try {
    await ensureSchema(db);
    // Hold the write lock while allocating the next arbitrary-precision ID.
    transaction = await db.transaction("write");
    const result = await transaction.execute("SELECT value FROM proclamation_counter WHERE singleton = 1");
    const id = (BigInt(result.rows[0].value) + 1n).toString();
    const createdAt = new Date().toISOString();
    await transaction.execute({
      sql: "INSERT INTO proclamations (id, body, created_at) VALUES (?, ?, ?)",
      args: [id, body, createdAt],
    });
    await transaction.execute({
      sql: "UPDATE proclamation_counter SET value = ? WHERE singleton = 1",
      args: [id],
    });
    await transaction.commit();
    return { id, body, createdAt };
  } finally {
    transaction?.close();
    db.close();
  }
}
