# Browser API client

## Purpose

Keep the browser's HTTP contract in one module. The client sends one request per call. Callers decide when to save, retry, refresh, cancel or show a dialog.

## Location

[public/js/api.js](../../../public/js/api.js) targets the relative URL `api.php` through the browser's existing validation cookie. It has no application imports. The external Bearer-token endpoint is separate.

## Inputs/Outputs

- `listNotes` accepts a limit, search term, repeated tags, cursor, matching snippets and an optional signal. The sidebar chooses its page size. Global search requests matching snippets.
- `listOpenTodos`, `getNote`, `getNoteVersion`, `getTags` and `getGroups` read the corresponding server views or fields.
- `createNote` and `updateNote` take a JSON payload and optional `{ keepalive: true }`. Markdown import also uses `createNote`.
- `deleteNote`, `setPinned`, `moveNote`, `renameGroup`, `updateNoteSharing` and `setDefaultPublished` build their own payloads. Passing `null` to `setDefaultPublished` clears the default.
- Successful calls resolve to the parsed server payload. [note-summary.js](../../../public/js/note-summary.js) normalizes flags and tags, builds summaries and sorts pinned notes first, then newest first. Collection writes now belong to [state operations](state-management.md). Only the base list accepts missing entries during an upsert. Filtered results retain server-defined membership.

## Flow/Behavior

To add an operation:

1. Define the server contract in the [Notes API](../../api/notes-api.md). Check the handler's method, field names, status codes and error payloads.
2. Export a named operation from `api.js`. Use the private `request` helper for query parameters or a JSON body. Pass a caller-owned signal for cancellable reads.
3. In the feature module, check the active selection, revision or query after awaiting the result. Validate operation-specific fields, apply the named state operation, and render only accepted responses.
4. Add success and failure cases to [browser-api.html](../../../tests/browser-api.html). Cover server behavior in [api_notes_integration.php](../../../tests/api_notes_integration.php) and delayed editor writes in [editor-write-races.html](../../../tests/editor-write-races.html).

## Edge Cases/Failure Modes

- Non-success HTTP responses and JSON payloads containing a truthy `error` reject with `ApiError`. Read `status` and `data` for structured details, including errors delivered with HTTP 200.
- Invalid JSON raises a parse error with the HTTP status and original cause. Network and abort failures propagate unchanged. A cancelled request may still finish, so callers also check for stale results.
- HTTP 409 has operation-specific meaning. Content saves offer overwrite or refresh, moves signal stale data, and group renames ask for confirmation on `merge_required`. Only the caller can authorize a retry.
- [save.js](../../../public/js/save.js) owns save execution, retry policy and unload guards. State operations own queue flag transitions, stable draft identities and acknowledgement application. A keepalive request has no delivery guarantee.

## Related Files

- [Save behavior](../../js/save-behavior.md)
- [Note lifecycle](../../js/note-lifecycle.md)
- [Group moves and renames](../../js/note-groups.md)
- [Sharing and links](../../js/sharing-and-links.md)
