# english-navy

The English Navy — a small web app for collaborative, consensus-based definitions.

- **Front end**: no build step, no framework, and **zero external dependencies**.
  Plain ES modules (`.mjs`) loaded via `<script type="module">`, with pushState
  routing and an in-browser mock API.
- **Back end**: plain-JavaScript (ESM) **Vercel serverless functions** under
  `/api`, using **Turso** with a two-tier database layout. Its only dependency
  is Turso's official `@libsql/client`; auth uses Node's built-in `crypto`.

## Highlights

- **No TypeScript, no React, no Vite, no bundler.**
- **No external dependencies or web fonts** — everything is local (system font
  stack, inline SVG crest).
- **PushState routing** (History API) — clean URLs, no `#` hash.
- **Local mock API toggle**: on localhost, open the app with `?api=mock`. That persists
  `api = "mock"` in `sessionStorage`, so the mock stays active across navigation
  and reloads for the whole session.
- **Sign up** with an invite code, email address, and password.
  When no users exist, the invite code `0000-0000-0000` creates the initial account.
- **Realm proclamations**: open a Realm from Realms to read its announcements.
  Only the owner can publish; all members can read. Proclamations are read-only
  plain text (up to 10,000 characters), numbered from 1 independently in each
  Realm. IDs are arbitrary-precision positive integers, stored and returned as
  decimal strings, never JSON numbers. Number allocation and publication are
  atomic in the Realm's database.

## Run it

Requires Node.js.

```bash
npm install   # installs @libsql/client (backend only)
npm run build # writes the deployable static frontend to dist/
npm start     # or: node server.mjs
```

The dev server serves the static front end and routes `/api/*` to the same
handler modules Vercel runs, using the `local` database provider by default.

Then open:

- http://localhost:3000/ — uses the real backend API (local libSQL provider)
- http://localhost:3000/?api=mock — uses the in-browser mock API instead

Set `PORT` to change the port (defaults to `3000`).

If an API route cannot be loaded, check the server logs for the underlying
error. In a fresh checkout, run `npm install` before starting the server.

## Project layout

```
index.html          App shell; loads src/app.mjs as a module
styles.css          Styling (no external fonts)
server.mjs          Static server + local /api router (dev only)
vercel.json         Vercel config (build output, headers, functions, SPA rewrites)
.env.example        Backend environment variables (Turso, auth)
src/                FRONT END (zero dependencies)
  app.mjs           Bootstrap: registers routes, starts router
  router.mjs        PushState router (no hash)
  layout.mjs        Shared header/nav chrome
  ui.mjs            DOM helpers + inline SVG crest
  api/
    index.mjs       Chooses mock vs real API (?api= -> sessionStorage)
    mock.mjs        In-browser mock backend (sessionStorage "database")
    real.mjs        Real client: fetches the /api backend
  views/            home, realms, words, definitions, signup, welcome, notfound
api/                BACKEND (Vercel serverless functions, ESM)
  health.js  signup.js  login.js  me.js  profile.js  realms.mjs  realm-content.mjs
lib/                BACKEND shared modules
  config.mjs        Env config + provider selection
  http.mjs          Request/response helpers (Node + Vercel compatible)
  auth.mjs          scrypt password hashing + HMAC session tokens
  db.mjs            libSQL client factories (primary + per-user)
  primary.mjs       Primary DB: users table + connection to secondary DBs
  userdb.mjs        Per-user secondary DB schema + profile access
  realmdb.mjs       Realm words, picks, argument maps, and history
  provisioner.mjs   Creates each user's database (Turso API or local file)
  session.mjs       Resolve authenticated user from Bearer token
```

## How the mock toggle works

`src/api/index.mjs` reads `?api=mock` on localhost and writes it to `sessionStorage`.
Every API call then routes to the mock or the real backend API based on that
stored value, so navigating with pushState — which drops the query string —
keeps the choice for the rest of the session. Use `?api=mock` for the in-browser
mock during local development; production always calls the backend under `/api`.

## Backend API (Vercel + Turso)

Plain-JavaScript ESM serverless functions live in `/api` and deploy to Vercel
as-is. Each route is capped at a **30s max duration** via `vercel.json`.

Routes:

| Method | Route                                | Purpose                                                                                                                                      |
| ------ | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`                        | Liveness + active DB provider                                                                                                                |
| POST   | `/api/signup`                        | Redeem invite code + create account + provision the user's own database. When no users exist, `0000-0000-0000` bootstraps the first account. |
| POST   | `/api/login`                         | Authenticate and set an HttpOnly session cookie                                                                                              |
| GET    | `/api/me`                            | Current account                                                                                                                              |
| DELETE | `/api/me`                            | Clear the session cookie                                                                                                                     |
| GET    | `/api/profile`                       | Read the user's **secondary** database                                                                                                       |
| PUT    | `/api/profile`                       | Write the user's **secondary** database                                                                                                      |
| POST   | `/api/profile?pageRank=record/reset` | Record or reset signed-in top-menu page ranks in the user's **secondary** database                                                           |
| GET    | `/api/invite-codes`                  | List invite codes created by the current user                                                                                                |
| POST   | `/api/invite-codes`                  | Create 1-100 invite codes, up to 100 total per user                                                                                          |
| GET    | `/api/proclamations?realmId=…`       | Realm details and proclamations, newest first (members only)                                                                                 |
| POST   | `/api/proclamations?realmId=…`       | Publish `{ "body": "Plain text" }` (owner only); returns `{ "proclamation": { "id": "1", "body": "Plain text", "createdAt": "…" } }          |
| GET    | `/api/realm-content`                 | List words, a word with picks, a definition's argument map, or history                                                                       |
| POST   | `/api/realm-content`                 | Create words, fork/pick definitions, argue, and collapse side threads                                                                        |

Realms hold Word/Phrase objects distinguished by a `Clarifier` field (not a nested hierarchy). Users continuously pick the definition they agree with most; ties are shown together as the Current Definition. Each definition has a Structured Argument Map. Side threads collapse into a single consensus message when every **active** participant agrees. Inactive members drop out of that required pool after 30 days of system-level inactivity. There are no countdown timers or voting windows.

### Two-tier database architecture

- **Primary database** — user accounts and invite codes. Each `users` row also
  stores the **connection** (`db_url` + `db_auth_token`) to that user's own
  database, and invite codes point back to the user who created them.
- **Secondary databases** — one Turso database **per user**, provisioned on
  sign-up. Per-user application data (e.g. `profile`) lives here, reached using
  the connection stored in the primary database.

### Providers

The same `@libsql/client` talks to both, selected by `DB_PROVIDER`:

- `turso` (production): per-user databases are created through the Turso
  Platform API and reached over `libsql://`.
- `local` (development, the default when no `TURSO_API_TOKEN` is set): per-user
  databases are local libSQL files under `.data/` — protocol-identical to Turso,
  so the whole flow runs end-to-end with no credentials.

### Configuration

See [`.env.example`](.env.example). For production on Vercel, set:
`TURSO_API_TOKEN`, `TURSO_ORG`, `TURSO_GROUP`, `TURSO_PRIMARY_DB_URL`,
`TURSO_PRIMARY_DB_AUTH_TOKEN`, and `AUTH_SECRET`. `TURSO_GROUP` must match an
existing Turso group. `AUTH_SECRET` must be at least 32 characters outside
local development. Set `ALLOWED_ORIGINS` only when non-same-origin browser
clients need API access.

Locally, `npm start` runs everything (the dev server routes `/api/*` to the same
handler modules Vercel would run), defaulting to the `local` provider.

Run `node scripts/test-proclamations.mjs` for proclamation permissions,
Realm isolation, numeric ordering, and concurrent arbitrary-precision numbering.
