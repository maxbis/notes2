# Notes API

## Purpose

Describe the HTTP entrypoint, request routing, and the note-oriented API contract used by the frontend application.

## Location

The [browser API client](../public/js/browser-api.md) calls the cookie-authenticated handlers. They share [browser_json.php](../../api/browser_json.php) for decoding write bodies and emitting JSON. Invalid JSON and scalar bodies receive HTTP 400. The external endpoint keeps its own authentication, payload limits and error format.

- API entrypoint: `/Users/maxbisschop/dev/www/notes2/api.php`
- External API implementation: `/Users/maxbisschop/dev/www/notes2/api/external_notes.php`
- Environment loader: `/Users/maxbisschop/dev/www/notes2/api/environment.php`
- Shared note creation: `/Users/maxbisschop/dev/www/notes2/api/note_create.php`
- External public entrypoint: `/Users/maxbisschop/dev/www/notes2/public/api/notes.php`
- GET handler: `/Users/maxbisschop/dev/www/notes2/api/handlers/get.php`
- POST handler: `/Users/maxbisschop/dev/www/notes2/api/handlers/post.php`
- PUT handler: `/Users/maxbisschop/dev/www/notes2/api/handlers/put.php`
- DELETE handler: `/Users/maxbisschop/dev/www/notes2/api/handlers/delete.php`

## Inputs/Outputs

- Inputs:
  - `GET` requests for paginated summaries, group prefixes, tags, open todos, one note by `id`, or lightweight freshness fields
  - `POST` requests for note creation
  - `PUT` requests for note updates, title-only moves, pinning, and public-default setting changes
  - `DELETE` requests for note removal
  - HTTPS `POST /api/notes` requests authenticated with `NOTES_API_TOKEN`
- Outputs:
  - JSON responses for notes, note lists, metadata updates, and errors
  - `409 conflict` responses for optimistic-lock failures
  - `404` responses when note targets do not exist

## Flow/Behavior

1. `api.php` always aims to return JSON.
   - shutdown and exception handling convert fatals into JSON payloads
   - config, database helpers, sanitization config, and utility functions are loaded before dispatch

2. `GET` requires a note ID or an explicit view.
   - `GET api.php?view=tags` returns a `tags` array with one entry per tag across the entire collection. Each entry contains `tag`, integer `count` and `last_used` (the latest update timestamp of a note with that tag).
   - Tag totals ignore search terms, filters and pagination. The response includes no note content. An empty collection returns `{"tags":[]}`.
   - Authenticated requests without `id` or `view` return HTTP 410 Gone. Replace the former full-list call with `GET api.php?view=list` and follow each `next_cursor`. Fetch individual bodies by ID.
   - An unsupported view without an ID, or an empty or array-valued ID, returns HTTP 400. The supported views are `list`, `groups`, `tags` and `todos`.
   - With `id`, the API returns one note by `hash_id`
   - With `fields=version,updated_at`, the API returns only freshness data for the selected note

3. `GET view=groups` returns collection-wide title prefixes for autocomplete and moves.
   - The response is `{"groups":[...]}` and contains no note titles or content.
   - Prefixes follow the same three-level title split used by the sidebar: `Group` and `Group.Subgroup`.
   - Parent prefixes are counted across notes in that group and in its subgroups.
   - Decimal titles such as `ROC.Version 2.0` contribute only the parent prefix.
   - Empty segments, titles that start with `.`, and trailing-dot prefixes are omitted.
   - Prefix spelling is preserved, including case variants, and the list is ordered by use count and then path.
   - Follow [note groups](../js/note-groups.md) for the split rules, including `..` escapes and the three-level cap.

4. `GET view=list` returns a bounded metadata-only list.
   - `content` and the internal numeric note ID are omitted
   - each item includes `hash_id`, `title`, `preview`, `is_pinned`, timestamps, `version`, and `tags`
   - `limit` defaults to 50 and accepts values from 1 through 100
   - `q` performs a case-insensitive substring search across title, complete HTML content, and tags
   - `tags` accepts a comma-separated value or a query-string array and requires every selected tag to match
   - results sort by pin flag, update time and numeric ID, all descending
   - when `has_more` is true, send the opaque `next_cursor` as the URL-encoded `cursor` parameter with the same search and tag filters
   - the final page returns `next_cursor: null`. Malformed cursors return HTTP 400.
   - the cursor stores the last returned sort key, so deleting that note does not invalidate the next page. Changes that move notes ahead of the cursor may require refreshing the list.
   - `schema.sql` includes the optional `idx_notes_list` index for this ordering
   - each page includes `public_default_hash_id` for the default published note

5. Sidebar previews are stored in `notes.preview`.
   - Browser and external creates, versioned updates and forced saves generate previews from the complete sanitized HTML in the same statement that stores the content. Conflict copies use the previous server HTML.
   - The shared helper separates blocks, strips tags, decodes entities and normalizes whitespace. It keeps up to 160 characters and adds an ellipsis when truncated.
   - List requests return the stored text. Only rows with a null preview need a temporary conversion while the backfill runs. An empty string is a completed preview.
   - Searches with `snippets=match` and a query generate contextual snippets from the full content.
   - Follow the [database installation and upgrade procedure](../database/schema-and-migrations.md) before using the updated API.

6. `POST` creates notes.
   - request JSON can contain `title`, `content`, `tags`, and `is_pinned`
   - note HTML is sanitized before insert
   - the inserted note is reloaded and returned with tags attached
   - a repeated browser draft ID returns the existing note with `draft_replayed: true`. Save newer edits with a versioned PUT using the initial draft version.

7. `POST /api/notes` creates notes for trusted external tools.
   - it is separate from the cookie-authenticated browser API
   - it accepts only the fields `title`, `content_html`, and optional `group`
   - an existing process `NOTES_API_TOKEN` takes precedence; otherwise the application loads it from the project-root `.env`
   - only the allowlisted `NOTES_API_TOKEN` and `NOTES_READ_API_TOKEN` variables can be read from `.env`; process values take precedence independently, and authentication uses `hash_equals`
   - `.env` must not be world-readable and remains excluded from Git
   - requests must use HTTPS and the exact `Bearer <token>` authorization scheme
   - `group` may be one segment or `Parent.Subgroup`, up to 40 characters
   - `group` is stored using the existing `Group. Title` convention, including a subgroup path such as `ROC.React. Title`
   - omitting `group`, or using `Other`, stores the plain title so the webinterface applies its existing `Other` group
   - the stored title is later split by the same dotted-name rules as browser titles, so a request title that itself contains a non-decimal `.` can become an extra subgroup unless the caller accounts for that split
   - note creation delegates to `create_note`, the same storage path used by the browser `POST`
   - HTML is sanitized by `sanitize_note_html` before the prepared insert
   - the endpoint has a 128 KiB request limit and a 60,000-byte HTML limit
   - unknown fields and uncontrolled group names are rejected
   - successful responses return `201` with the note ID, external title, group, and editor URL

8. `PUT` handles sharing, settings, pinning, moves, and note updates.
   - `set_public_default` stores or clears the Default Published note
   - `set_sharing` publishes, disables, or regenerates a note’s public link
   - `set_pinned` toggles a note’s pinned flag and bumps its version
   - `move_note` updates only the title, using `hash_id`, `title`, and `expected_version`
   - a successful move bumps the note version and returns `hash_id`, `title`, `version`, and `updated_at`
   - `rename_group` rewrites every title in a group or subgroup, using `path`, `name`, and optional `confirm_merge`
   - `name` must be one segment without `.`
   - when the destination already exists, the first rename returns `409 merge_required` with `note_count` and `destination_count`
   - a confirmed merge sends `confirm_merge: true` and then rewrites the source titles
   - a successful rename returns the new `path`, `note_count`, and the updated note titles and versions
   - standard note update writes title, content, tags, and pin state

9. Standard `PUT` note updates use optimistic locking.
   - the client sends `expected_version`
   - the server updates only when the database version matches
   - a mismatch returns `409 conflict` with current server data and version details

10. Forced overwrite is explicit.
   - when `force_overwrite` is true and the server has a newer version, the API first copies the overwritten server version into a new note
   - the original note is then updated unconditionally and its version is bumped

11. `DELETE` removes a note by `hash_id`.
   - deleting the Default Published note also clears the default setting
   - the response includes the remaining `public_default_hash_id`, or `null`

## Edge Cases/Failure Modes

- When request JSON is invalid:
  - handlers return `400 Invalid JSON`

- When the external API token is missing from the environment:
  - the external endpoint returns a safe `500 api_not_configured` response

- When `.env` is unreadable, world-readable, duplicated, or malformed:
  - the external endpoint returns a generic `500` without exposing the token or configuration details

- When external authentication is missing, malformed, or invalid:
  - the external endpoint returns `401 unauthorized`

- When the external endpoint is used over plain HTTP:
  - it returns `400 https_required` before processing credentials or content

- When an external request or its HTML content exceeds a configured limit:
  - it returns `413 payload_too_large`

- When an external request uses an unsupported method:
  - it returns `405 method_not_allowed` and advertises `Allow: GET, POST`

- When metadata-list `limit` is malformed or outside 1 through 100:
  - the API returns `400`

- When metadata-list `q` is longer than 200 characters:
  - the API returns `400`

- When database preparation or execution fails:
  - shared database error helpers emit JSON error responses

- When a note is missing:
  - browser single-note GETs return `{"error":"Note not found"}`; external GET returns HTTP 404 with `not_found`
  - pin updates and standard updates can return `404`

- When the client omits `expected_version` on a normal update:
  - the API rejects the request with `400`

- When `move_note` sends a stale `expected_version` or a missing note:
  - the API returns `409` so the client can refresh before retrying

- When `move_note` sends a title longer than 120 characters:
  - the API returns `400`

- When `rename_group` uses `Other`, a dotted name, or a missing group:
  - invalid names return `400`
  - a missing group returns `404`

- When `rename_group` would exceed the 120-character title limit:
  - the API returns `400` and leaves every title unchanged

- When overwrite-copy logic runs during a force overwrite:
  - the copied note title gains ` (version overwritten)` so the prior server version remains inspectable

## Related Files

- `/Users/maxbisschop/dev/www/notes2/api.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/get.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/post.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/put.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/delete.php`
- `/Users/maxbisschop/dev/www/notes2/api/error_handler.php`
- `/Users/maxbisschop/dev/www/notes2/api/external_notes.php`
- `/Users/maxbisschop/dev/www/notes2/api/environment.php`
- `/Users/maxbisschop/dev/www/notes2/api/note_create.php`
- `/Users/maxbisschop/dev/www/notes2/public/api/notes.php`
- `/Users/maxbisschop/dev/www/notes2/tests/api_notes_integration.php`
- `/Users/maxbisschop/dev/www/notes2/tests/environment_test.php`
- `/Users/maxbisschop/dev/www/notes2/api/tags_helper.php`
- `/Users/maxbisschop/dev/www/notes2/api/pin_helper.php`
- `/Users/maxbisschop/dev/www/notes2/api/settings_helper.php`
- `/Users/maxbisschop/dev/www/notes2/docs/js/note-groups.md`
- `/Users/maxbisschop/dev/www/notes2/tests/notes_pagination.php`
- `/Users/maxbisschop/dev/www/notes2/tests/note_moves.php`


## External read API: GET /api/notes

GET uses **only** `NOTES_READ_API_TOKEN`; POST retains `NOTES_API_TOKEN`. Both require HTTPS and exact `Authorization: Bearer <token>` authentication before note queries. Browser `api.php` retains its validation-cookie gate; neither external token bypasses that gate. Configure different token values: identical configured values disable POST. No nginx route or URL change is required, and no MCP connector is included.

The shared [note_read.php](../../api/note_read.php) implements browser and external search, all-tags filtering, pagination, contextual excerpts and single-note retrieval. The external adapter explicitly selects response fields and excludes sharing tokens, numeric database IDs, version metadata and server settings. All external responses, including errors and POST responses, carry `Cache-Control: no-store, private`, `Pragma: no-cache` and `Vary: Authorization`.

| Parameter | Contract |
| --- | --- |
| `q` | Optional substring across title, full stored HTML and tags, browser collation semantics; whitespace normalized; maximum 200 characters / 800 input bytes. |
| `tags` | Optional comma-separated tags; maximum 10, each nonempty and at most 64 characters, maximum 2600 input bytes. Lowercased, whitespace-normalized, deduplicated and sorted; every selected tag must match. |
| `limit` | Digits, 1–100 inclusive, at most three input characters; default 50. |
| `cursor` | Optional encrypted continuation from the preceding response, at most 512 characters; use unchanged search filters. Bound to normalized q/tags and current read token. |
| `id` | Alternative to all search parameters: exactly 22 ASCII letters/digits, the public hash ID. |

Unknown parameters, arrays, malformed UTF-8, control characters, empty/oversized tags, incompatible `id` parameters and invalid cursors return `400 invalid_parameters`. An empty query lists the collection. Empty results return `notes: []`, `has_more: false`, `next_cursor: null`.

Results sort by pinned status, update time and database sort ID descending, matching the browser. The external cursor encrypts and authenticates the existing browser sort key using OpenSSL AES-256-GCM; it never exposes its numeric ID. Deleting the anchor note does not break continuation. Concurrent edits may move a note before the cursor; restart the search for a fresh view. Token rotation invalidates outstanding cursors. Browser and external cursors are not interchangeable. Cursors are stateless and have no expiry separate from token rotation.

Search response (HTTP 200):

```json
{
  "ok": true,
  "notes": [{
    "id": "AbCdEf0123456789GhIjKl",
    "title": "ROC. Planning",
    "excerpt": "De planning voor volgende week.",
    "tags": ["werk"],
    "updated_at": "2026-12-28 10:30:00",
    "url": "https://notes.example.com/app.php?note=AbCdEf0123456789GhIjKl"
  }],
  "next_cursor": null,
  "has_more": false,
  "query": {"q": "planning", "tags": ["werk"], "limit": 20}
}
```

Matching excerpts use full content and contain at most 180 characters plus leading/trailing ellipses. Title-only or tag-only matches fall back to the content preview. Without q, the usual stored preview is used. HTML entities are decoded and whitespace is normalized. Titles retain the stored group prefix. Timestamps retain the database format/timezone (no UTC suffix).

Single-note response (HTTP 200):

```json
{"ok":true,"note":{"id":"AbCdEf0123456789GhIjKl","title":"ROC. Planning","content_html":"<p>De planning.</p>","content_text":"De planning.","tags":["werk"],"updated_at":"2026-12-28 10:30:00","url":"https://notes.example.com/app.php?note=AbCdEf0123456789GhIjKl"}}
```

Plain text is derived from the entire stored HTML, separating blocks, stripping tags, decoding entities and collapsing whitespace. A single-note response returns the existing full stored body; page sizes are bounded to 100 summaries with bounded excerpts.

Request examples:

```sh
curl --get 'https://notes.example.com/api/notes' \
  -H 'Authorization: Bearer YOUR_NOTES_READ_TOKEN' \
  --data-urlencode 'q=planning' --data-urlencode 'tags=werk' --data-urlencode 'limit=20'
curl --get 'https://notes.example.com/api/notes' \
  -H 'Authorization: Bearer YOUR_NOTES_READ_TOKEN' \
  --data-urlencode 'q=planning' --data-urlencode 'tags=werk' --data-urlencode 'cursor=RETURNED_CURSOR'
curl --get 'https://notes.example.com/api/notes' \
  -H 'Authorization: Bearer YOUR_NOTES_READ_TOKEN' \
  --data-urlencode 'id=AbCdEf0123456789GhIjKl'
```

Errors consistently use `{"ok":false,"error":{"code":"not_found","message":"Note not found."}}`. Status/code pairs include `400 https_required`, `400 invalid_parameters`, `401 unauthorized`, `404 not_found`, `405 method_not_allowed`, `500 api_not_configured` and `500 internal_error`. Internal exceptions never enter responses. The read token has collection-wide access; protect it like private note data.

## Ubuntu configuration and verification

Keep the existing write token and add an independently generated read token to the protected project-root `.env` (outside `public/`):

```dotenv
NOTES_API_TOKEN=YOUR_EXISTING_WRITE_TOKEN
NOTES_READ_API_TOKEN=YOUR_NEW_READ_TOKEN
```

Generate values independently with `openssl rand -hex 32`. Make `.env` readable by the PHP-FPM owner/group only, for example `sudo chown DEPLOY_USER:www-data .env` and `sudo chmod 640 .env`. Do not overwrite existing configuration. A missing read token disables GET without requiring the write token to change. No `.env` reload is needed unless tokens are supplied as PHP-FPM process variables; update those pool variables and reload the installed PHP-FPM service if applicable.

Install/verify PHP-FPM, `php-mysql` (mysqli/mysqlnd), `php-xml` (DOM), `php-mbstring`, and PHP OpenSSL support. The existing schema/preview migrations are prerequisites; no new migration is needed. Retain the existing [nginx routing](../public/nginx-document-root.md), ensure PHP sees the trusted TLS status and Authorization header, and do not cache authenticated API responses in an upstream proxy.

Run `php tests/environment_test.php`, `php tests/external_notes_guards.php`, `php tests/notes_pagination.php` and the HTTP integration suite using the local-only commands in [README](../../README.md#ubuntu-installeren-en-lokaal-controleren). The guard tests need no database. Pagination tests use connection-local temporary tables. Integration tests need a local configured database, a local browser validation key and distinct placeholder tokens; fixture notes are removed afterward. Never run these fixture-creating tests against production.
