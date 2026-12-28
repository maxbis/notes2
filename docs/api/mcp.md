# Remote read-only Notes MCP

The canonical endpoint is `https://notes.qool.ovh/mcp/`, including the trailing slash. The directory entrypoint `public/mcp/index.php` loads `public/mcp.php`, matching the existing `/api/notes/` wrapper pattern. Always configure the exact canonical URL; MCP clients must not depend on redirects. Deployment and verification steps are below.

## Protocol and dependencies

Runtime: PHP 8.2+ with DOM, mbstring, mysqli/mysqlnd, OpenSSL and the existing Notes database/schema. Composer locks the official `mcp/sdk` at **0.10.0** and Nyholm PSR-7 at the resolved lockfile version. Run `composer install --no-dev --prefer-dist --optimize-autoloader` when building a release and `composer check-platform-reqs --no-dev` on the target PHP runtime. Ship root `vendor/` with the full app; it must stay outside the `public/` document root. Existing `public/vendor/` contains browser assets and is unrelated. Use a current Composer 2 release; the local Composer executable reported that it was outdated, so no Composer executable was upgraded as part of this task.

The [official SDK](https://github.com/modelcontextprotocol/php-sdk) is maintained jointly with the PHP Foundation/Symfony, but remains pre-1.0/experimental. Review upgrades and rerun interoperability tests before changing the lockfile. Its native sessionless HTTP transport suits PHP-FPM, so no custom JSON-RPC dispatcher, persistent PHP daemon, Node runtime, Redis or writable session directory is needed in production. Node and Python are development/test tooling only. Codex connects directly to PHP; no local Node MCP connector is required. The credential helper is separate from the server.

The installed client is **codex-cli 0.180.0-alpha.5.1**. The matching public [Codex source](https://github.com/openai/codex/blob/rust-v0.180.0-alpha.5/codex-rs/Cargo.toml) uses RMCP 3.14.0; its [protocol modes](https://github.com/openai/codex/blob/rust-v0.180.0-alpha.5/codex-rs/rmcp-client/src/protocol_mode.rs) distinguish discovery from legacy initialization. We serve the **2025-11-25** handshake revision, with the newer protocol era disabled explicitly. Unsupported initialize versions receive a counteroffer of 2025-11-25. This is intentionally a small, read-only handshake server; compatibility with the actual installed binary is covered by the isolated app-server test, not inferred solely from current documentation.

Transport follows the [2025-11-25 Streamable HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports):

- POST accepts one JSON-RPC object, never batches. Require `Content-Type: application/json` and `Accept: application/json, text/event-stream`.
- Initialize advertises only tools and the private-note usage instructions. Subsequent requests carry `MCP-Protocol-Version: 2025-11-25`. Missing headers use the SDK's 2025-03-26 compatibility assumption; recognized older transport headers are accepted, but initialize always negotiates 2025-11-25. Unknown/new-era headers return HTTP 400.
- The SDK handles initialize, ping, tool discovery/calls, initialized/cancellation notifications and method/parameter errors. Accepted notifications return 202 with an empty body.
- Responses are finite JSON. Authenticated GET returns 405 (no optional SSE listener); DELETE returns 405 (no sessions to terminate). No `Mcp-Session-Id`, resumability, server requests, subscriptions or background notifications. Each request can use any FPM worker. Initialization is a client lifecycle step; the server does not keep a per-client initialized flag or require another handshake after a worker change.
- No streaming or long-lived worker is needed. Normal FastCGI buffering can remain enabled. Do not copy SSE recipes that reserve FPM workers or disable buffering globally.

## Tools and safeguards

Exactly `search_notes(query, tags?, cursor?, limit?)` and `get_note(id)` are registered. The published tool names, argument schemas and results preserve the original connector contract; extra text refinements enforce UTF-8/control-character, query/tag and cursor limits before reading the database. Both tools have `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true`.

Search returns `{ok, notes, has_more, next_cursor, query}` with `id`, `title`, `excerpt`, `tags`, `updated_at`, `url` for each note. Retrieval returns `{ok, note}` with `id`, `title`, `content_text`, `tags`, `updated_at`, `url`; no `content_html`. Each success includes the same object as `structuredContent` and serialized text. Missing notes and execution failures are `isError` tool results. Envelope, method and schema errors use JSON-RPC errors; HTTP auth/transport failures use the appropriate 4xx/5xx. Database/configuration exception messages are never returned or logged by the MCP handlers.

The implementation calls shared `notes_external_read_params`, `notes_read_list`, `notes_read_one`, `notes_list_plain_text` and encrypted cursor functions directly. There are no HTTP calls back to REST and no MCP writes. Pagination retains existing filter/token binding and pin/update ordering. Editor URLs use existing `config.php`/`app_config.php` base URL configuration; no caller-supplied URL is accepted.

Only `NOTES_READ_API_TOKEN` authenticates MCP requests, through a timing-safe Bearer comparison. Use the existing protected root `.env` or FPM environment. MCP never uses `NOTES_API_TOKEN` or browser cookies for authorization. The existing REST write guard continues rejecting the read token and disabling writes if read/write tokens accidentally match. Keep the two tokens distinct. Rotating the read token invalidates old cursors and affects both REST reads and both connectors. This is a private bearer integration for Codex, not an OAuth authorization server; do not use `codex mcp login` for it.

HTTPS is verified using trusted PHP `HTTPS`/port state, never `X-Forwarded-Proto`. All supplied Origin headers are rejected with 403, including the site's own Origin and `null`; Codex sends no Origin. Cross-origin browser clients are deliberately unsupported. Host is restricted to `notes.qool.ovh` and local loopback names. No CORS wildcard is emitted.

All app-level responses, including errors, get `Cache-Control: no-store, private`, `Pragma: no-cache`, and `Vary: Authorization, Origin`. POST bodies are capped at 16 KiB, JSON depth at 32, final responses at 2 MiB. Tool data text has a 700,000-byte preflight cap to allow for duplicated structured/text output; overflow gives a safe tool error, never a partial note. Database reads still materialize the requested bounded page/full note; PHP memory/time budgets and existing database privileges apply. There is no new rate limiter; use existing perimeter limits if needed, without logging request bodies or Authorization headers.

## Local setup and tests

```sh
composer install --no-interaction --prefer-dist
npm ci --ignore-scripts
python3 tests/run_mcp_tests.py
```

Install PHP extensions above, Python 3, Node 24+ and MariaDB tools (`mariadbd`, `mariadb-install-db`, `mariadb`). The suite creates an app copy, MariaDB data directory/database, placeholder tokens and browser cookie under `/private/tmp`, binds only loopback, and deletes everything afterward. It copies source files listed by Git, excluding hidden files and ignored secrets; it never loads the checkout's `config.php`, `.env`, personal Codex configuration or production data. The test router simulates HTTPS in PHP only; never deploy `tests/` or enable its TLS simulation in production. No manual app configuration or fixture creation is needed. Local socket permissions may require approval outside a restricted sandbox.

Tests cover initialization/counteroffers, version headers, ping, notifications, discovery, exact tool schemas/annotations, both tools with the official TypeScript MCP HTTP client, and both tools/discovery through the installed Codex app-server using a temporary `CODEX_HOME`. They also cover missing/invalid/write-token auth, Origin/Host, HTTPS spoofing rejection, methods/content negotiation, malformed/oversized requests, search/tag filters, pagination, missing notes, input errors, database failure redaction and no-store headers. The existing REST integration suite verifies writes/sanitization, read/write separation and cookie-authenticated browser creation, plus environment and auth guard tests. These are HTTP/API regression checks, not a visual browser review or nginx/FPM deployment test.

## Directory routing and PHP-FPM deployment

Deploy `public/mcp/index.php` alongside `public/mcp.php` and the full app. The existing nginx `public/` document root, directory index handling and PHP-FPM location serve `/mcp/` just like `/api/notes/`. No dedicated nginx location or service reload is required on the current deployment. Do not retain earlier exact-match rules that reject `/mcp/` if you installed those proposed rules elsewhere.

Use the trailing slash in every MCP client and smoke test. A request to `/mcp` may receive nginx's directory redirect; clients should connect directly to `/mcp/` so authentication and POST semantics do not depend on redirect behavior. The directory wrapper enters the MCP handler directly, without the browser login gate.

Install the production dependencies pinned in `composer.lock` into root `vendor/`, outside `public/`. The wrapper does not replace the SDK. No FPM pool changes are needed when the existing PHP runtime satisfies Composer's platform checks and FPM can read `vendor/` and the protected `.env`.

Retain existing HTTPS and Authorization forwarding. The handler rejects requests whose trusted PHP HTTPS state is absent. Existing nginx HTTP-to-HTTPS redirects may occur before PHP; clients must use HTTPS directly and must never send credentials over HTTP. The app emits no-store headers and rejects supplied Origin headers. Normal finite-response FastCGI buffering can remain enabled; no daemon, sessions, streaming worker, or SSE configuration is needed.

## Deployment and rollback checklist

1. Build a reviewable release from source plus `composer.lock`, install locked production dependencies, check PHP platform requirements, and run the local suite against the actual directory wrapper. Keep the previous release for rollback. No database migration is introduced.
2. Deploy the full app and root `vendor/` with existing configuration/secret files preserved, not replaced. Exclude tests/development `node_modules/` from the web server release. Do not run any fixture suite against production.
3. Verify `/mcp/` reaches the directory wrapper with no redirect. Confirm HTTPS, Authorization forwarding, no-store responses and any CDN bypass. Existing directory routing requires no nginx/FPM reload.
4. Run the read-only smoke checks below before changing a working registration. Verify the browser login/editor and ordinary REST reads still work; do not create a production fixture just to test writes.
5. Update Codex only after deployment verification. On failure, restore the previous release; no schema or data rollback is needed. The retired local connector is archived as described below if a transport rollback is needed.

## Read-only production smoke test

On a trusted workstation install the locked dev-only MCP client with `npm ci --ignore-scripts`. Securely supply the existing read token to the process environment. Set `NOTES_SMOKE_QUERY` to one focused term known to match an existing note, then run:

```sh
node scripts/smoke_mcp.mjs
```

This verifies HTTPS initialization/discovery and both read-only tools, refuses redirects, checks no-store, and prints only pass/fail (no titles, bodies, SQL or token). It fetches at most one matching summary and its note. It never writes. `NOTES_MCP_URL` defaults to the production URL; only HTTPS `/mcp/` URLs without credentials, query strings or fragments are accepted.

Also check, without sending a real token in an argument or URL: unauthenticated HTTPS `/mcp/` returns 401 with no redirect/no-store; requests with an Origin return 403; authenticated GET/DELETE return 405; invalid versions return 400; plain HTTP requests are rejected by PHP when they reach it; existing nginx HTTP-to-HTTPS redirects may precede PHP. Do not use `curl -v`, shell tracing, request-header logging, or paste tokens into commands/chat. Check existing production REST and browser behavior with ordinary read actions. Production TLS, directory routing, dependency loading, authentication and both tool calls have been verified through the installed Codex client. Repeat applicable smoke checks after subsequent deployments.

## Verified production configuration

The directory wrapper and locked production dependencies are deployed on qool. The installed Codex client successfully discovered exactly the two read-only tools, searched production, followed a pagination cursor, and retrieved one matching note with its editor URL. No private contents or credentials were printed. No nginx/FPM changes or service reloads were required.

The local `notes` registration now uses Streamable HTTP at `https://notes.qool.ovh/mcp/`. A short-lived credential-header helper reads the existing owner-only token file; no local Node MCP server or exported GUI environment variable is required:

```toml
[mcp_servers.notes]
url = "https://notes.qool.ovh/mcp/"
http_headers_helper = "/opt/homebrew/bin/python3 /Users/maxbisschop/.config/notes-mcp/http_headers.py"
startup_timeout_sec = 20
tool_timeout_sec = 30
```

The helper and credential file reside in `~/.config/notes-mcp/`, outside the project. This private configuration directory remains active despite its historical name; do not delete it during connector cleanup. The helper is an authentication command, not an MCP connector: Codex itself sends HTTPS requests directly to PHP. Never run the helper manually with its output displayed, because its JSON contains the Authorization header. Restart or reconnect an existing Codex session to load registration changes.

## Notes skill and retired connector

The `$notes` skill uses the registered remote `notes.search_notes` and `notes.get_note` tools for reads. It retains its existing `scripts/create_note.py` helper and separate write-token handling for note creation. Neither workflow needs the retired Node connector.

The former `/Users/maxbisschop/dev/www/notes-mcp` project has been moved intact to `/Users/maxbisschop/.codex/backups/notes-mcp-retired`. It is an inactive archive, not part of the production release or Codex's active connection. The private file `~/.config/notes-mcp/codex-notes-stdio.rollback.toml` contains the old STDIO registration updated to reference that archive. To roll back, save the active remote table, replace only `[mcp_servers.notes]` with the saved table, and restart/reconnect Codex. The credential file remains in its existing private location.

Node.js dependencies in this Notes repository remain development tooling for MCP interoperability and smoke tests. They are separate from the archived local server and are still required for those tests. Keep the REST API and its read/write credentials: existing integrations and the note-creation helper still use it.
