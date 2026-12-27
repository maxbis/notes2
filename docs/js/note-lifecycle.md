# Note Lifecycle

## Purpose

Document how notes are loaded, selected, created, updated, refreshed, and deleted across the main frontend state and save pipeline.

## Location

- Note selection, create, delete, pin, and freshness: `/Users/maxbisschop/dev/www/notes2/public/js/notes.js`
- Sidebar list rendering: `/Users/maxbisschop/dev/www/notes2/public/js/notes-list.js`
- Search, pagination, and list-view tabs: `/Users/maxbisschop/dev/www/notes2/public/js/notes-query.js`
- Title grouping, autocomplete, and moves: `/Users/maxbisschop/dev/www/notes2/docs/js/note-groups.md`
- Note summary normalization: `/Users/maxbisschop/dev/www/notes2/public/js/note-summary.js`
- Save queue and conflict handling: `/Users/maxbisschop/dev/www/notes2/public/js/save.js`
- Shared frontend state: `/Users/maxbisschop/dev/www/notes2/public/js/state.js`
- App wiring: `/Users/maxbisschop/dev/www/notes2/public/app.js`
- Shared inspector and context-menu actions: `/Users/maxbisschop/dev/www/notes2/public/js/note-actions.js`
- Save deep-dive: `/Users/maxbisschop/dev/www/notes2/docs/js/save-behavior.md`

## Inputs/Outputs

- Inputs:
  - metadata lists and selected-note payloads from `api.php`
  - title, content, and tag edits from the editor
  - note selection, create, delete, and refresh actions
  - visibility and focus changes used for freshness checks and save triggers
- Outputs:
  - rendered note list with search, dotted-title grouping, and pin-aware ordering
  - serialized create and update requests
  - refreshed local state after saves, conflicts, or remote changes
  - stale-banner prompts when the server version changes elsewhere

## Flow/Behavior

1. App startup calls `loadNotes()`.
   - `notes-query.js` loads the first metadata page. `notes.js` then selects the requested or first note when the editor is still empty.
   - The frontend requests up to 100 metadata summaries per page on desktop and 20 on mobile from `api.php?view=list`.
   - Sidebar state omits complete note content and stores server-generated previews.
   - Summaries are normalized so missing tags become `[]` and pin flags become `0` or `1`.
   - Summaries are sorted with pinned notes first and then by `updated_at` descending.
   - Groups view splits each stored title on `.` into a parent group, optional subgroup, and display title. All notes view shows the full stored title. The split rules, autocomplete, and moves are documented in [note groups](note-groups.md).

2. The app chooses an active note.
   - If the URL contains `?note=...`, the frontend requests that note directly.
   - Otherwise the first metadata summary is selected.
   - Selection fetches complete content from `api.php?id=...` before populating the editor.
   - While selection is loading, editor inputs are disabled. `pendingNoteHashId` holds the target; active and selected IDs continue to identify the acknowledged note.
   - A newer selection aborts the previous request and stale responses are ignored.
   - The selected note is also synced back into the URL.

3. Search and tag filters run on the server.
   - `notes-query.js` owns debounce, request cancellation, pagination, and list-view tabs. `notes-list.js` renders the resulting summaries.
   - Search input is debounced for 250 milliseconds.
   - Search text and all active tags are sent to the metadata endpoint.
   - A newer query aborts the previous request and stale responses are ignored.
   - Clearing all filters returns immediately to the already loaded base summaries.

4. Editing changes local dirty state.
   - Title, rich-text content, HTML mode content, and tag edits all call `trackChanges()`.
   - The editor marks edits immediately. After 400 ms of inactivity or on an earlier save, it compares the draft with `savedTitle`, `savedContent`, and `savedTags`.
   - The check clears the dirty flag for empty drafts and unchanged notes.

5. Saves are queued.
   - `saveNote()` coalesces overlapping save requests into a single queue runner.
   - Only one network save runs at a time.
   - Queued requests merge `showFeedback` and `forceOverwrite` flags instead of sending concurrent writes.

6. Create and update behavior diverge.
   - New notes use `POST` and are skipped when the draft is only the placeholder note.
   - Existing notes use `PUT` with `expected_version` for optimistic locking.
   - After a successful save, `currentNote` keeps the complete payload while sidebar collections receive normalized summaries.
   - [Central state operations](../public/js/state-management.md) update ordering, summaries and acknowledged baseline together. Normal and unload saves both reject obsolete draft identities, while newer editor edits stay dirty.

7. Conflict handling is explicit.
   - A `409 conflict` response opens a conflict dialog.
   - If the user cancels, the app refreshes from the server.
   - If the user chooses overwrite, the app retries with `force_overwrite`.

8. Freshness monitoring runs in the background.
   - The app checks note freshness on interval and on window focus.
   - If a newer server version exists and there are no local edits, the app refreshes immediately.
   - If local edits exist, the stale banner is shown instead.

9. Deletion removes the chosen note.
   - The editor delete action targets the open note. On desktop, right-clicking a sidebar note and choosing **Delete…** targets that row without selecting it. Confirmation names the target note.
   - For the open note, existing saves, metadata writes and unload creates finish before DELETE. An uncertain create is removed by its stable draft ID. Successful removal records a session tombstone and removes both summary entries. A delayed response cannot clear a different active note or resurrect the deleted note.
   - Deleting another note preserves the editor, unsaved content, draft tags, and autosave timer, including for a new draft. Pending metadata writes for the target finish before deletion, and concurrent selection waits for the delete request. Filtered lists and tag counts refresh after removal.
   - When the open note is removed, selection moves to another available note when possible.

10. The compact editor footer uses one status label.
    - Saved notes show `Updated today at HH:mm`, `Updated yesterday at HH:mm`, or `Updated D Mon YYYY at HH:mm`, using local calendar dates and 24-hour time. The tooltip retains the full timestamp, and relative dates refresh each minute and when returning to the tab.
    - Editing shows **Unsaved changes**. Normal and unload saves show **Saving…** until completion, then the acknowledged server timestamp. Failed saves and edits typed during a save retain unsaved feedback. Late responses cannot change another note's status.
    - The footer, mobile menu, inspector, and context menu use **Link**, with **Copy editable link** as the tooltip.

11. Desktop note context menus target the clicked note.
    - Pin, sharing, edit links, PDF export, and version history work in Groups and All notes views without switching the editor. Background actions load the target's saved payload and preserve another note's dirty draft, tags, HTML mode, autosave timer, and save queue.
    - On the open note, pinning and link actions retain their save safeguards. PDF export continues to use the current editor contents, including unsaved edits.
    - Restoring another note's history updates that note's summary and filtered lists. Restores register a pending metadata write so selection of the same note waits for the restored payload.

## Edge Cases/Failure Modes

- When the current draft is only the placeholder:
  - create is skipped intentionally
  - the app avoids filling the database with empty notes

- When multiple save triggers happen close together:
  - the queue prevents overlapping requests from generating self-conflicts

- When the server version changes during editing:
  - the stale banner warns the user before local changes are silently replaced

- When local storage is unavailable:
  - group expansion state and list-view preference persistence fail quietly
  - core note behavior still works

- When a stored title uses `.` as a name separator:
  - Groups view nests at most two folder levels and shows the remaining text as the note title
  - later dots stay in the display title
  - a title with no usable group prefix appears under `Other`

- When API responses are malformed or non-JSON:
  - the JSON reader throws
  - the app logs errors and falls back to existing UI state rather than partially updating with bad data

- When a note or search response arrives after a newer request:
  - the stale response is ignored
  - it cannot replace the editor or sidebar state selected by the newer action

- When the API returns a continuation cursor, the sidebar shows a **Load more notes** button.
  - An intersection observer loads the next page within 160 pixels of the bottom. The button also works without observer support.
  - The base list and filtered list keep separate cursors. Changing filters cancels pending requests and starts a fresh filtered list.
  - Pages merge by hash ID. Grouped mode preserves the visible row when earlier groups grow.
  - When a request fails, the sidebar keeps loaded notes and offers a manual retry.
  - Loaded summaries stay in memory. Sidebar tag counts come from a separate collection-wide request that runs in parallel with the first page.

## Related Files

- `/Users/maxbisschop/dev/www/notes2/public/js/notes.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/notes-list.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/notes-query.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/note-summary.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/save.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/state.js`
- `/Users/maxbisschop/dev/www/notes2/public/app.js`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/get.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/post.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/put.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/delete.php`
- `/Users/maxbisschop/dev/www/notes2/docs/js/save-behavior.md`
- `/Users/maxbisschop/dev/www/notes2/docs/js/note-groups.md`
- `/Users/maxbisschop/dev/www/notes2/public/js/note-groups.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/group-autocomplete.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/note-moves.js`
