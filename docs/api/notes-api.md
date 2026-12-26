# Notes API

## Purpose

Describe the HTTP entrypoint, request routing, and the note-oriented API contract used by the frontend application.

## Location

The [browser API client](../public/js/browser-api.md) calls the cookie-authenticated handlers. They share [browser_json.php](../../api/browser_json.php) for decoding write bodies and emitting JSON. Invalid JSON and scalar bodies receive HTTP 400. The external endpoint keeps its own authentication, payload limits and error format.

- API entrypoint: `/Users/maxbisschop/dev/www/notes2/api.php`
- External write API implementation: `/Users/maxbisschop/dev/www/notes2/api/external_notes.php`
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
   - only `NOTES_API_TOKEN` is read from `.env`, and the loaded value is compared with `hash_equals`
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
  - it returns `405 method_not_allowed` and advertises `Allow: POST`

- When metadata-list `limit` is malformed or outside 1 through 100:
  - the API returns `400`

- When metadata-list `q` is longer than 200 characters:
  - the API returns `400`

- When database preparation or execution fails:
  - shared database error helpers emit JSON error responses

- When a note is missing:
  - single-note GETs return `{"error":"Note not found"}`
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
