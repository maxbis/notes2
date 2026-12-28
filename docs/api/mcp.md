# Remote read-only Notes MCP

The endpoint is `https://notes.qool.ovh/mcp`, with no trailing slash. This source change is implemented and tested locally only. It has not been deployed and production connectivity has not been verified. No personal Codex configuration, existing local connector, notes skill, REST implementation, browser authentication, or note-creation code was changed.

## Protocol and dependencies

Runtime: PHP 8.2+ with DOM, mbstring, mysqli/mysqlnd, OpenSSL and the existing Notes database/schema. Composer locks the official `mcp/sdk` at **0.10.0** and Nyholm PSR-7 at the resolved lockfile version. Run `composer install --no-dev --prefer-dist --optimize-autoloader` when building a release and `composer check-platform-reqs --no-dev` on the target PHP runtime. Ship root `vendor/` with the full app; it must stay outside the `public/` document root. Existing `public/vendor/` contains browser assets and is unrelated. Use a current Composer 2 release; the local Composer executable reported that it was outdated, so no Composer executable was upgraded as part of this task.

The [official SDK](https://github.com/modelcontextprotocol/php-sdk) is maintained jointly with the PHP Foundation/Symfony, but remains pre-1.0/experimental. Review upgrades and rerun interoperability tests before changing the lockfile. Its native sessionless HTTP transport suits PHP-FPM, so no custom JSON-RPC dispatcher, persistent PHP daemon, Node runtime, Redis or writable session directory is needed in production. Node and Python are development/test tooling only. The PHP app has no runtime dependency on `notes-mcp`.

The installed client is **codex-cli 0.180.0-alpha.5.1**. The matching public [Codex source](https://github.com/openai/codex/blob/rust-v0.180.0-alpha.5/codex-rs/Cargo.toml) uses RMCP 3.14.0; its [protocol modes](https://github.com/openai/codex/blob/rust-v0.180.0-alpha.5/codex-rs/rmcp-client/src/protocol_mode.rs) distinguish discovery from legacy initialization. We serve the **2025-11-25** handshake revision, with the newer protocol era disabled explicitly. Unsupported initialize versions receive a counteroffer of 2025-11-25. This is intentionally a small, read-only handshake server; compatibility with the actual installed binary is covered by the isolated app-server test, not inferred solely from current documentation.

Transport follows the [2025-11-25 Streamable HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports):

- POST accepts one JSON-RPC object, never batches. Require `Content-Type: application/json` and `Accept: application/json, text/event-stream`.
- Initialize advertises only tools and the private-note usage instructions. Subsequent requests carry `MCP-Protocol-Version: 2025-11-25`. Missing headers use the SDK's 2025-03-26 compatibility assumption; recognized older transport headers are accepted, but initialize always negotiates 2025-11-25. Unknown/new-era headers return HTTP 400.
- The SDK handles initialize, ping, tool discovery/calls, initialized/cancellation notifications and method/parameter errors. Accepted notifications return 202 with an empty body.
- Responses are finite JSON. Authenticated GET returns 405 (no optional SSE listener); DELETE returns 405 (no sessions to terminate). No `Mcp-Session-Id`, resumability, server requests, subscriptions or background notifications. Each request can use any FPM worker. Initialization is a client lifecycle step; the server does not keep a per-client initialized flag or require another handshake after a worker change.
- No streaming or long-lived worker is needed. Normal FastCGI buffering can remain enabled. Do not copy SSE recipes that reserve FPM workers or disable buffering globally.

## Tools and safeguards

Exactly `search_notes(query, tags?, cursor?, limit?)` and `get_note(id)` are registered. Published schemas match the standalone connector; extra text refinements enforce UTF-8/control-character, query/tag and cursor limits before reading the database. Both tools have `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true`.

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

## Nginx and PHP-FPM deployment configuration

These are proposed changes only. The live vhost and FPM pool have not been inspected. Keep the existing root pointed at the release's `public/` directory, preserve other routes, and use **the existing FPM socket/upstream** in `fastcgi_pass` below. `/run/php/php8.3-fpm.sock` is the concrete Ubuntu PHP 8.3 example, not a verified production path. Add these exact-match locations to the TLS server; do not create a `public/mcp/` directory or rely on a front-controller fallback:

```nginx
location = /mcp {
    client_max_body_size 16k;
    error_page 413 = @notes_mcp_too_large;
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME $document_root/mcp.php;
    fastcgi_param SCRIPT_NAME /mcp.php;
    fastcgi_param HTTPS on;
    fastcgi_param HTTP_AUTHORIZATION $http_authorization;
    fastcgi_pass unix:/run/php/php8.3-fpm.sock;
    fastcgi_request_buffering on;
    fastcgi_buffering on;
    fastcgi_cache off;
    fastcgi_intercept_errors off;
    fastcgi_read_timeout 30s;
    fastcgi_hide_header Cache-Control;
    add_header Cache-Control "no-store, private" always;
}

location @notes_mcp_too_large {
    default_type application/json;
    add_header Cache-Control "no-store, private" always;
    return 413 '{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Request is too large."}}';
}

location = /mcp/ {
    add_header Cache-Control "no-store, private" always;
    return 404;
}

location = /mcp.php {
    add_header Cache-Control "no-store, private" always;
    return 404;
}
```

In the port-80 server, reject `/mcp` rather than redirecting it. If that server currently has a server-level `return 301`, move its existing redirect into `location /` so this exact location can take effect. Preserve its existing canonical HTTPS destination for all other paths:

```nginx
location = /mcp {
    default_type application/json;
    add_header Cache-Control "no-store, private" always;
    return 400 '{"jsonrpc":"2.0","id":null,"error":{"code":-32000,"message":"This endpoint requires HTTPS."}}';
}
# Existing HTTP-to-HTTPS behavior for other paths remains in location /.
```

The exact `/mcp` FastCGI route avoids the production `/api/notes` → `/api/notes/` directory redirect. Existing REST routes are untouched. Do not redirect MCP POSTs, add slash normalization, cache them in a CDN, or run these requests through the browser login gate. Ensure the CDN/reverse proxy also bypasses caching and does not redirect this path. Preserve Authorization, Accept, Content-Type and MCP-Protocol-Version headers. With an upstream TLS terminator, derive HTTPS status only from trusted proxy configuration, and adapt `HTTPS on` to that trusted route. Do not expose a plaintext listener that sets `HTTPS on` indiscriminately.

No FPM pool changes are needed if it already runs PHP 8.2+ with the extensions, can read the app/root `vendor/`, and can read the existing protected `.env`. Keep secrets outside `public/` and keep existing ownership/mode restrictions. If tokens are already supplied as process/pool environment variables, retain that mechanism; FPM's `clear_env` means shell exports alone may not reach workers. Never place tokens in nginx configuration or command arguments. No new read token, write token, session store or worker-affinity setting is required. Set `display_errors=Off` in production and retain suitable finite execution/memory limits. Reload FPM only if changing its pool/environment/extensions or to invalidate an opcode cache that does not check timestamps; perform an nginx syntax check and reload after routing changes.

## Deployment and rollback checklist

1. Build a reviewable release from source plus `composer.lock`, install locked production dependencies, check PHP platform requirements, and run the local suite. Keep the previous release and nginx stanza for rollback. No database migration is introduced.
2. Deploy the full app and root `vendor/` with existing configuration/secret files preserved, not replaced. Exclude tests/development `node_modules/` from the web server release. Do not run any fixture suite against production.
3. Add the TLS/HTTP routing above using the existing root and FPM socket. Confirm any CDN bypass, HTTPS and Authorization forwarding. Run `nginx -t`, then reload nginx. Reload FPM only as described above.
4. Run the read-only smoke checks below. Keep the local connector registered until they pass. Verify the browser login/editor and ordinary REST reads still work; do not create a production fixture just to test writes.
5. Cut over Codex only after deployment verification. On failure, restore the previous nginx configuration/release and reload relevant services; no schema or data rollback is needed. Independently restore Codex's saved local `[mcp_servers.notes]` table and restart it. The standalone connector checkout remains available and unchanged.

## Read-only production smoke test (pending deployment)

On a trusted workstation install the locked dev-only MCP client with `npm ci --ignore-scripts`. Securely supply the existing read token to the process environment. Set `NOTES_SMOKE_QUERY` to one focused term known to match an existing note, then run:

```sh
node scripts/smoke_mcp.mjs
```

This verifies HTTPS initialization/discovery and both read-only tools, refuses redirects, checks no-store, and prints only pass/fail (no titles, bodies, SQL or token). It fetches at most one matching summary and its note. It never writes. `NOTES_MCP_URL` defaults to the production URL; only HTTPS `/mcp` URLs without credentials, query strings or fragments are accepted.

Also check, without sending a real token in an argument or URL: unauthenticated HTTPS `/mcp` returns 401 with no redirect/no-store; requests with an Origin return 403; authenticated GET/DELETE return 405; invalid versions return 400; plain HTTP `/mcp` returns 400 with no redirect. Do not use `curl -v`, shell tracing, request-header logging, or paste tokens into commands/chat. Check existing production REST and browser behavior with ordinary read actions. Real TLS, nginx/FPM permissions, deployed dependency versions, CDN behavior and production Codex access remain pending until this checklist is executed.

## Codex cutover preserving the `notes` name

The official [Codex MCP guide](https://developers.openai.com/codex/mcp/) documents Streamable HTTP and `bearer_token_env_var`. Save the current local `notes` table securely as the rollback configuration. Replace that table (do not create a duplicate `notes` table or keep its stdio command/args) with:

```toml
[mcp_servers.notes]
url = "https://notes.qool.ovh/mcp"
bearer_token_env_var = "NOTES_READ_API_TOKEN"
startup_timeout_sec = 15
tool_timeout_sec = 30
```

No literal credential appears in this configuration. Make the existing read token available to **the Codex process**, not just an unrelated terminal. The existing connector documents a private `~/.config/notes-mcp/credentials.env` file (directory mode 700, file mode 600); its contents were not inspected. Node can reuse that file to launch terminal Codex without sourcing it as shell code or placing the token in argv. Obtain the absolute Codex executable path with `command -v codex`, then use a private launcher like this (replace only the executable path):

```sh
node --env-file=/Users/maxbisschop/.config/notes-mcp/credentials.env --input-type=module -e '
  import { spawn } from "node:child_process";
  if (!process.env.NOTES_READ_API_TOKEN) process.exit(1);
  const child = spawn("/absolute/path/to/codex", process.argv.slice(1), {
    stdio: "inherit", env: process.env
  });
  child.on("exit", code => process.exit(code ?? 1));
  child.on("error", () => { console.error("Could not launch Codex."); process.exit(1); });
'
```

Run this only in a private shell without tracing; the value stays out of argv, URLs and TOML. Node's inherited environment overrides the env file, so remove a stale inherited `NOTES_READ_API_TOKEN` before launching if necessary. This is a credential-loading launcher, not a local MCP connector: Codex talks HTTPS directly to PHP. For GUI Codex, use an approved secure launcher/environment mechanism and fully restart the application so it inherits the variable; a terminal export does not modify an already-running GUI process. Do not put the value in a LaunchAgent plist or dotfile. A missing variable causes authentication failure; it is not an invitation to use the write token. No personal configuration or credential value was read or changed in this task.

After restart, verify `/mcp` discovery exposes only `notes.search_notes` and `notes.get_note`; then explicitly request a focused search and a full read, checking citations use returned titles/editor URLs. The server name and tools stay the same, so the existing notes skill's operational read workflow needs no change. Its explanatory paragraph calling the connector local, and its reconnect-local wording, become stale after cutover and should be updated separately to describe remote access with the local connector as rollback. The skill and creation helper are unchanged in this task. To roll back, restore the saved local table and restart Codex; do not delete/rebuild the existing connector as part of cutover.
