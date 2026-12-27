# Frontend state operations

## Purpose

Keep related state changes together without adding a framework, subscriptions, or an event bus. The mutable default export from `state.js` remains available to readers. Named operations own transitions that cross properties or modules.

## Location

- [State and operations](../../../public/js/state.js)
- [Summary conversion and ordering](../../../public/js/note-summary.js)
- [Pure tag values](../../../public/js/tag-values.js)
- [State regression tests](../../../tests/state-operations.mjs)
- [Browser lifecycle regressions](../../../tests/editor-write-races.html)

## Inputs/Outputs

Operations receive API payloads, validated metadata, draft identities, revisions, or query generations. They synchronously update the shared object and return acceptance/status where the caller needs it. They do not fetch, render, write local storage, schedule timers, resolve promises, or dispatch events. Summary conversion retains the existing detached HTML-to-text preview fallback when a payload lacks a server preview; supplying `preview` makes these operations usable without a DOM, as the Node tests demonstrate.

### State inventory and ownership

All shared properties are listed here. Controllers own effects; `state.js` owns the related transitions.

- Active note: `currentNote` is the acknowledged server note, not the editor draft. `selectedNoteHashId` identifies that note. `pendingNoteHashId` identifies a requested note while the previous note remains active. `activeNoteEpoch` changes on activation/reset, including a return to the same hash.
- Draft identity and dirty tracking: `newNoteHashId` survives failed or uncertain creates. `editRevision` increases on edits. `hasUnsavedChanges` is marked immediately and checked against the baseline after the existing debounce.
- Acknowledged baseline: `savedTitle`, `savedContent`, `savedTags`, and `originalVersion`. Tags are copied and normalized. Metadata may advance the title/version baseline without replacing saved content or draft tags.
- Editor draft: title and rich-text HTML live in the editor DOM; `currentTags` holds draft tags. `isHtmlMode` and `htmlModeRawHtml` belong to `editor.js`; source-mode input in `app.js` updates the canonical HTML. The unused `htmlModeDirty` property was removed.
- Save coordination: `autoSaveTimer`, `changeCheckTimer`, `saveQueue`, and `unloadSavePromise` belong to `save.js`. `saveQueue` has `runnerPromise`, `pending`, `pendingShowFeedback`, `pendingForceOverwrite`, and `idleWaiters`. Operations coalesce/detach values; the controller runs promises, resolves waiters, and cancels timers. `isIndicatorSaveInProgress` belongs to the manual-save UI in `app.js`.
- Collections: `notes` and `searchResults` contain summaries, never complete content. New saves enter the base collection. Existing filtered rows may be patched, but the server decides filtered membership.
- Search and pagination: `searchTerm`, `searchRevision`, `isNotesQueryLoading`, `notesCursor`, and `searchCursor`. `notes-query.js` owns debounce, cancellation, observer, and request sequence checks. Query generations additionally protect state application.
- Tags: `availableTags` contains collection-wide tag counts and recency; `activeTagFilters` and `showAllSidebarTags` are sidebar choices. `tags.js` owns the tag request and rendering; tag changes invalidate obsolete filtered results.
- Pinning and sharing: pin/public flags are fields on the active note and summaries. `publicDefaultHashId` is the shared setting. There is no second pin/sharing copy.
- UI preferences: `listView` remains the flat/groups choice. Storage keys stay `notes2.listView`, `notes2.folderState`, and `notes2.noteMode`. View/edit mode, collapsed groups, dialog state, and mobile sidebar visibility remain owned by their DOM/local-storage controllers rather than adding duplicate shared booleans.

`state.js` also owns a private session-long set of deleted hashes. It is intentionally not cleared by a draft reset: a delayed list/read/save/default response must not restore a note deleted in this browser session. Hashes are not reused by normal note creation.

### Local controller state

Selection sequence counters, freshness interval handles, and the per-note metadata promise map remain in `notes.js`. Query and load sequence counters plus pagination status and observers remain in `notes-query.js`. They coordinate effects, not additional note data. Autocomplete request/revision/index, drag source/target/scroll timers, move undo state, group-rename busy status, global-search results and active index, dialog focus, toolbar selection ranges, and inspector metric caches remain local to their feature. Global-search results are transient dialog projections and do not replace sidebar search state.

## Flow/Behavior

### Available operations

- `createInitialState()` creates independent initial arrays and queue objects. Production uses one shared instance.
- `activateNote(note)` sets active/selected note, baseline, tags, summary and a new generation together. `beginNoteSelection` and `finishNoteSelection` track loading without changing the acknowledged selection.
- `resetDraftState()` starts a blank draft, clears baseline, draft tags, obsolete timer references, pending selection and queued save flags. It returns old timer handles; callers cancel them. It retains a running save and its waiters so completion can settle normally. The generation rejects its obsolete response.
- `markDraftChanged()` increments the revision and marks dirty in constant time. It does not serialize editor HTML.
- `retainDraftIdentity`, `captureDraftIdentity`, and `isCurrentDraft` keep create retries stable and distinguish separate visits to the same note.
- `applySavedNote(note, identity, revision)` rejects unrelated/deleted/regressive responses, advances the acknowledged baseline, and marks clean only when no newer edit or create replay needs reconciliation. A failed request never calls this operation.
- `queueSave`, `takeQueuedSave`, and `takeSaveWaiters` coalesce flags and detach values for the save controller. `reconcileReplayedDraft` queues a follow-up at version one, preserving conflict detection after a lost create response.
- `updateNoteSummary` upserts and sorts summaries, refusing older versions. `patchNoteSummaries` patches existing rows. It cannot introduce a full-content field.
- `applyNoteMetadata` accepts title/pin/time/version fields only. An active note advances only from the expected consecutive version. `applyPinState` returns `applied`, `stale`, or `unrelated`; a version gap updates the pin flag without claiming unseen content was loaded.
- `applySharingState` updates its own note and clears its default when disabled. `applyPublicDefault` ignores deleted hashes.
- `applyGroupRename` patches affected summaries and consecutive active-note metadata. Its status tells the controller whether to update the visible title or show stale state. It never reloads editor content.
- `removeNote` removes both collection entries, clears a matching default, records the deletion, and resets the active draft only if it is the deleted note. An uncertain create ID also counts as the active draft. The caller cancels active draft timers before removal and decides what to display next.
- `replaceDraftTags`, `replaceAvailableTags`, and `touchAvailableTags` copy/normalize tags and update catalog recency. Saved tags are written privately as part of baseline transitions.
- `beginSearch` invalidates old results and returns a query revision. `resetSearchState` clears results/cursor/loading together. `applyNotesPage` replaces or appends deduplicated summaries and its matching cursor, rejecting obsolete filtered query revisions and deleted rows. Known newer summary versions win over delayed reads. `applyNotesList` applies the base page and default setting together.

### Invariants

- When `currentNote` exists, its hash equals `selectedNoteHashId`. A pending selection lives separately, and the UI can highlight it while disabling the old editor.
- Baseline content represents the last accepted server acknowledgement. Editor DOM and draft tags may be newer. Metadata must never copy full content or server tags onto that draft.
- `originalVersion` describes the editor's known content version. Do not advance it through a metadata version gap. A replay intentionally uses version one for the next update, even if the replay response contains newer server content.
- A dirty edit during a save keeps its editor values and tags. Revision changes trigger another comparison after acknowledgement. Failure preserves the current draft and retry ID.
- Cancellation alone is insufficient. Verify request sequence, active identity, revision, or query generation after every relevant `await` before applying state and rendering.
- Deleted hashes remain excluded from later list/save/default operations for the session.
- Resets invalidate identities and queued overwrite flags. They do not pretend an in-flight write was cancelled or discard its unresolved waiters.

### Adding a transition

For a new content write, keep the same separation as the save controller:

```js
const identity = captureDraftIdentity();
const revision = state.editRevision;
const payload = readDraft(); // DOM read belongs to the controller
const note = await updateNote(buildPayload(payload, state.originalVersion));
if (!applySavedNote(note, identity, revision)) return;
// Render the accepted acknowledgement. Recheck the latest draft if its revision changed.
renderInspector();
```

For a new metadata feature, add one operation beside `applyNoteMetadata`. Whitelist its fields, define its version rule, patch the applicable summaries, and preserve draft content. Capture the old title before applying a title response; replace the visible input only if it still equals that old baseline. Add a state test and a delayed-response browser test before wiring the feature's rendering.

For a filtered request:

```js
const queryRevision = beginSearch(searchTerm);
const page = await listNotes({ searchTerm, tags, limit: 100, signal });
if (!applyNotesPage(page.notes, page.next_cursor, { filtered: true, queryRevision })) return;
renderNotesList(searchTerm);
```

A controller must also invalidate its local request sequence and cancel obsolete work, as `notes-query.js` does for list requests and `notes.js` does for selection. These examples omit feature-specific errors and payload validation.

Direct assignment is appropriate for a single controller-owned effect handle or display choice: timer handles, running queue/unload promises, manual save indicator, HTML canonical string/mode, list view, and sidebar expansion. Tag-filter assignments remain in `tags.js` followed immediately by search invalidation. Do not directly assign active-note, baseline, collection, or multi-field search state in a new feature.

## Edge Cases/Failure Modes

- When selection changes during a save, the acknowledgement is ignored for the new editor; a later selection fetches the server state normally.
- When a create response is lost, the retry reuses its draft hash. A replay advances the baseline but retains local edits and uses the existing conflict dialog for the follow-up.
- When deletion overlaps an existing write, the controller waits for the queue, metadata write, or pending unload promise before DELETE. If a create response was lost or replayed, DELETE targets the stable draft ID even without an acknowledged active note. A delete response for a different active note only removes the target collection entries. A changed confirmation target is ignored.
- When group renaming completes during typing, only safe metadata is applied; local title/content remain editable and dirty. An unexplained version gap shows stale state rather than acknowledging unseen content.
- When a page fails, existing pagination retry behavior remains in the controller. Search failures clear their matching filtered result/cursor/loading state.
- When Markdown import cannot save the current draft, it stops before creating another server note.
- Browser unload delivery remains best effort; centralized state does not change browser delivery guarantees.

## Related Files

- [Browser API client](browser-api.md)
- [Note lifecycle](../../js/note-lifecycle.md)
- [Save behavior](../../js/save-behavior.md)
- [Tags and inspector](../../js/tags-and-inspector.md)
- [Groups](../../js/note-groups.md)
- [Refactoring review and verification](../../js/state-centralization-review.md)
