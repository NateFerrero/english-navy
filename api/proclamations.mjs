import {
  handlePreflight, sendJson, readJsonBody, withErrors, methodNotAllowed, httpError, checkRateLimit,
} from "../lib/http.mjs";
import { requireUser } from "../lib/session.mjs";
import { ensurePrimarySchema, findRealmForUser, publicRealm } from "../lib/primary.mjs";
import { ensureUserSchema } from "../lib/userdb.mjs";
import { createProclamation, listProclamations } from "../lib/proclamations.mjs";

export default withErrors(async function handler(req, res) {
  if (handlePreflight(req, res)) return;
  if (!["GET", "POST"].includes(req.method)) return methodNotAllowed(res, ["GET", "POST"]);

  const user = await requireUser(req);
  await ensurePrimarySchema();
  const url = new URL(req.url || "/api/proclamations", "http://localhost");
  const realmId = url.searchParams.get("realmId") || "";
  const realm = await findRealmForUser(realmId, user.id);
  if (!realm) throw httpError(404, "Realm not found.", "REALM_NOT_FOUND");
  if (req.method === "POST" && realm.role !== "owner") {
    throw httpError(403, "Only the Realm owner can publish proclamations.", "OWNER_REQUIRED");
  }

  const db = await ensureUserSchema(user);
  let connection;
  try {
    const result = await db.execute({
      sql: "SELECT db_url, db_auth_token FROM user_realm_access WHERE realm_id = ?",
      args: [realmId],
    });
    connection = result.rows[0];
  } finally {
    db.close();
  }
  if (!connection) throw httpError(409, "Realm database access is not available.", "REALM_ACCESS_UNAVAILABLE");

  if (req.method === "GET") {
    return sendJson(res, 200, { realm: publicRealm(realm), proclamations: await listProclamations(connection) });
  }

  checkRateLimit(req, "proclamations-create", { limit: 60, windowMs: 15 * 60 * 1000 });
  const body = await readJsonBody(req);
  if (typeof body?.body !== "string" || !body.body.trim()) {
    throw httpError(400, "Enter proclamation text.", "TEXT_REQUIRED");
  }
  if (body.body.length > 10000) {
    throw httpError(400, "Keep proclamations to 10,000 characters or fewer.", "TEXT_TOO_LONG");
  }
  const proclamation = await createProclamation(connection, body.body.trim());
  return sendJson(res, 201, { proclamation });
});
