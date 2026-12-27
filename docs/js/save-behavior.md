# Save Behavior

## Purpose

Describe how note saves work during normal editing, context switches, and page exit so concurrency behavior is predictable and duplicate saves are easier to reason about.

## Location

- Main event wiring: `/Users/maxbisschop/dev/www/notes2/public/app.js`
- Save queue and unload fallback: `/Users/maxbisschop/dev/www/notes2/public/js/save.js`
- Note selection and new-note flow: `/Users/maxbisschop/dev/www/notes2/public/js/notes.js`
- Sidebar rendering after saves: `/Users/maxbisschop/dev/www/notes2/public/js/notes-list.js`
- Server-side update semantics: `/Users/maxbisschop/dev/www/notes2/api/handlers/put.php`

## Inputs/Outputs

- Inputs:
  - editor changes in title or content
  - tab visibility changes
  - page unload
- Outputs:
  - serialized `POST` create requests for new notes
  - serialized `PUT` update requests for existing notes
  - last-resort unload save attempts during page exit

## Flow/Behavior

1. Normal editing uses debounced auto-save.
   - Title, content and tag edits immediately mark the note dirty and restart both timers.
   - After 400 ms of inactivity, change detection and the visible inspector share one draft snapshot. Undoing all edits cancels the pending save.
   - The independent autosave delay is `AUTO_SAVE_DELAY_MS` (currently 4 seconds) from the last edit.
   - If the note is still dirty when that timer fires, the app calls the normal queued `saveNote(false)` path.

2. Normal saves are serialized.
   - `saveNote()` does not allow overlapping network saves.
   - If a save is already running, later save requests are coalesced and run after the current save completes.
   - `state.js` coalesces queue flags and applies acknowledgements; `save.js` owns promise execution, timers, API calls and rendering.
   - Each save reads the latest draft. If the edit revision changes during a request, the response updates the saved baseline and the editor checks the newer draft against it.
   - Selecting another note or starting a new one waits for pending edits to save. A failed save or remaining changes keep the current note open.
   - Before changing stored title, content or tags, the server preserves an eligible [history checkpoint](note-history.md) within the same transaction. The default interval is one hour with at most five checkpoints per note, configured in `config.php`.

3. Switching away from the tab flushes dirty work through the normal save queue.
   - When `document.hidden` becomes `true`, the app clears the debounce timer.
   - If the note is dirty, it immediately calls `saveNote(false)`.
   - This is intended for common context switches like changing tabs or switching apps.

4. Page exit still has a last-resort unload fallback.
   - On `beforeunload`, the app still calls `saveBeforeUnload()`.
   - This path exists only as a best-effort fallback for true page leave/close timing.
   - It does not force-overwrite version conflicts during unload.

5. Window `blur` no longer triggers saves.
   - Losing focus alone is too noisy and caused extra concurrent save paths.
   - Examples include DevTools focus, app switching, or short-lived focus changes inside the browser.

## Edge Cases/Failure Modes

- When the user switches context before the 4-second debounce finishes:
  - the dirty note is saved immediately on `visibilitychange`
  - this avoids waiting for idle time in common tab-switch cases

- When the browser is closing very quickly:
  - the queued save triggered by `visibilitychange` may not finish in time
  - `beforeunload` remains as a fallback, but unload timing is browser-dependent

- When another session updates the same note:
  - the normal save path still uses optimistic locking with `expected_version`
  - conflict handling continues to happen in the normal queued save flow

- When a new note has not been created yet:
  - the normal path should create it through the standard queued save flow
  - placeholder-only notes are ignored until the user enters meaningful content
  - unload behavior remains a best-effort fallback, not the primary creation mechanism

The [state architecture](../public/js/state-management.md) describes draft generations, replay reconciliation, timer ownership and baseline invariants. Resetting a draft invalidates old acknowledgements and queued overwrite flags while allowing a running save and its waiters to settle.

## Related Files

- `/Users/maxbisschop/dev/www/notes2/public/js/state.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/indicators.js`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/post.php`
