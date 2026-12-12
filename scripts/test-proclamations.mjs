import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataDir = await mkdtemp(path.join(os.tmpdir(), "english-navy-proclamations-"));
process.env.DB_PROVIDER = "local";
process.env.LOCAL_DATA_DIR = dataDir;
delete process.env.TURSO_PRIMARY_DB_URL;
delete process.env.TURSO_PRIMARY_DB_AUTH_TOKEN;

const { ensurePrimarySchema, insertUser, insertRealm } = await import("../lib/primary.mjs");
const { seedUserDatabase, grantRealmAccess } = await import("../lib/userdb.mjs");
const { getPrimaryClient, getConnectionClient } = await import("../lib/db.mjs");
const { createProclamation, listProclamations } = await import("../lib/proclamations.mjs");
const { signToken } = await import("../lib/auth.mjs");
const { default: handler } = await import("../api/proclamations.mjs");

function request(user, method, realmId, body) {
  const req = {
    method,
    url: `/api/proclamations?realmId=${encodeURIComponent(realmId)}`,
    headers: user ? { authorization: `Bearer ${signToken(user)}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  let status;
  let data;
  const res = {
    setHeader() {},
    writeHead(value) { status = value; },
    end(value) { data = JSON.parse(value); },
  };
  return handler(req, res).then(() => ({ status, data }));
}

try {
  await ensurePrimarySchema();
  const users = [];
  for (const id of ["owner", "member", "outsider"]) {
    const user = {
      id,
      email: `${id}@example.com`,
      password_hash: "unused",
      created_at: new Date().toISOString(),
      db_name: id,
      db_url: `file:${dataDir}/${id}.db`,
      db_auth_token: null,
    };
    await insertUser(user);
    await seedUserDatabase(user);
    users.push(user);
  }
  const [owner, member, outsider] = users;
  const realms = [];
  for (const id of ["first", "second"]) {
    const realm = {
      id,
      title: id,
      description: "",
      owner_user_id: owner.id,
      db_name: id,
      db_url: `file:${dataDir}/realm-${id}.db`,
      created_at: new Date().toISOString(),
    };
    await insertRealm(realm);
    await grantRealmAccess(owner, { realmId: id, dbUrl: realm.db_url });
    realms.push(realm);
  }
  const primary = await getPrimaryClient();
  await primary.execute({
    sql: "INSERT INTO realm_members (realm_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
    args: ["first", member.id, new Date().toISOString()],
  });
  primary.close();
  await grantRealmAccess(member, { realmId: "first", dbUrl: realms[0].db_url });

  assert.equal((await request(null, "GET", "first")).status, 401);
  assert.equal((await request(outsider, "GET", "first")).status, 404);
  assert.equal((await request(outsider, "POST", "first", { body: "No" })).status, 404);
  assert.equal((await request(owner, "GET", "missing")).status, 404);
  assert.equal((await request(member, "GET", "second")).status, 404);
  assert.equal((await request(member, "POST", "first", { body: "No" })).status, 403);
  assert.equal((await request(owner, "POST", "first", { body: " \n " })).status, 400);
  assert.equal((await request(owner, "POST", "first", { body: 123 })).status, 400);
  assert.equal((await request(owner, "POST", "first", null)).status, 400);
  assert.equal((await request(owner, "POST", "first", { body: "x".repeat(10001) })).status, 400);

  assert.deepEqual((await request(member, "GET", "first")).data.proclamations, []);
  const text = "<b>Plain text</b>\nA second line.";
  const first = await request(owner, "POST", "first", { body: text });
  assert.equal(first.status, 201);
  assert.equal(first.data.proclamation.id, "1");
  assert.equal(first.data.proclamation.body, text);
  assert.equal((await request(member, "GET", "first")).data.realm.role, "member");
  assert.deepEqual((await request(member, "GET", "first")).data.proclamations, [first.data.proclamation]);
  assert.equal((await request(owner, "POST", "second", { body: "Independent" })).data.proclamation.id, "1");

  for (let i = 2; i <= 10; i++) await createProclamation(realms[0], `Entry ${i}`);
  assert.deepEqual((await listProclamations(realms[0])).map((item) => item.id),
    ["10", "9", "8", "7", "6", "5", "4", "3", "2", "1"]);

  const large = 2n ** 256n;
  const db = await getConnectionClient(realms[0]);
  await db.execute({
    sql: "UPDATE proclamation_counter SET value = ? WHERE singleton = 1",
    args: [large.toString()],
  });
  db.close();
  const concurrent = await Promise.all([
    createProclamation(realms[0], "Concurrent A"),
    createProclamation(realms[0], "Concurrent B"),
  ]);
  assert.deepEqual(concurrent.map((item) => item.id).sort(), [(large + 1n).toString(), (large + 2n).toString()]);
  assert.equal((await listProclamations(realms[0]))[0].id, (large + 2n).toString());
  const published = await request(owner, "POST", "first", { body: "Large ID over JSON" });
  assert.equal(published.data.proclamation.id, (large + 3n).toString());

  const failureDb = await getConnectionClient(realms[0]);
  await failureDb.execute(`
    CREATE TRIGGER reject_test_proclamation BEFORE INSERT ON proclamations
    WHEN NEW.body = 'reject'
    BEGIN SELECT RAISE(ABORT, 'test rejection'); END
  `);
  failureDb.close();
  await assert.rejects(createProclamation(realms[0], "reject"), /test rejection/);
  assert.equal((await createProclamation(realms[0], "After failure")).id, (large + 4n).toString());
  console.log("proclamation tests passed");
} finally {
  await rm(dataDir, { recursive: true, force: true });
}
