# State centralization review

## Purpose

Record the P2 state refactoring, its baseline, implementation decisions, critical review and verification. The baseline is the complete working tree at task start, including the user's uncommitted API consolidation and group-management changes; it is not Git HEAD.

## Location

- [State architecture, full inventory and examples](../public/js/state-management.md)
- [State implementation](../../public/js/state.js)
- [Independent tests](../../tests/state-operations.mjs)
- [Browser race tests](../../tests/editor-write-races.html)

## Inputs/Outputs

The review covered the frontend's shared-state readers/writers, indirect array/object changes, local feature state, PHP shell/public entrypoints, API contracts/helpers, database/migration boundaries, existing tests and documentation. No backend, schema, styles, storage keys, production services or existing user data were changed by this task. No dependencies were added. Nothing was committed or pushed.

The API consolidation was already present in the working tree: `api.js` owns browser HTTP calls; feature modules use its named operations. This refactoring retains that work and moves collection mutation out of the existing summary helpers into state operations.

## Flow/Behavior

### Resulting architecture

One `state.js` remains sufficient. It owns active-note/baseline/draft transitions, collections, query state, tags, metadata and save queue flags. Existing controllers retain requests, cancellation, rendering, editor DOM, local storage, timers, promise execution and event handlers. `tag-values.js` contains pure normalization shared with the state module; `tags.js` re-exports its existing public read helpers. `note-summary.js` retains conversion and ordering without owning shared mutations.

The [architecture document](../public/js/state-management.md) inventories all properties, local controller state and available operations. Its principal transition families are:

- Activation/reset/selection: `activateNote`, `resetDraftState`, `beginNoteSelection`, `finishNoteSelection`.
- Draft acknowledgement: `markDraftChanged`, stable identity capture/check/retention, `applySavedNote` and replay reconciliation.
- Save coordination: queue coalescing, pending parameter capture and waiter detachment.
- Collections: summary upserts/patches and guarded note pages/list application.
- Metadata: title/move metadata, pins, sharing/default publication and group renames.
- Tags and query state: copied normalized draft/catalog tags, recency, query generation and coordinated search reset.
- Deletion: both collections, default, active/uncertain draft and session tombstones.

### Duplication removed

- Normal and unload saves use one acknowledgement operation for active note, baseline, version, selection, summary and clean-state handling.
- Loaded notes, new drafts and deleted drafts use shared activation/reset rules rather than repeating baseline/tag/selection assignments.
- Queue flag capture and clearing, replay scheduling and waiter detachment have named operations.
- Search result/cursor/loading replacement and reset are grouped; pagination deduplication and summary conversion are centralized.
- Pin, move, sharing and group responses use consistent summary/state operations instead of scattered object mutation.
- Tag normalization no longer requires importing tag UI from the state module. Baseline tags have one private owner.

### Before-and-after metrics

Scope: all `public/js/*.js` plus `public/app.js`, excluding tests, docs and PHP. Physical lines include comments and blank lines.

- Frontend modules: 28 before, 29 after; the addition is the small pure tag-values helper.
- Frontend lines: 7,193 before, 7,383 after. The increase documents and implements explicit state safeguards; line reduction was not the objective.
- Shared state top-level properties: 29 before, 31 after. Three generation/loading properties were added, unused `htmlModeDirty` was removed, and the unload boolean was replaced by the pending promise needed for safe deletion.
- Direct state assignments/updates across all modules: 119 before, 87 after.
- Direct assignments/updates outside `state.js`: 119 before, 28 after.
- Modules directly assigning shared state, including `state.js`: 6 before, 6 after. The state module now contains the centralized writes.
- Modules directly assigning shared state outside `state.js`: 6 before, 5 after.
- Static ES-module import cycles: zero before, zero after.
- `notes.js`: 1,016 to 1,001 lines; `save.js`: 340 to 316; `state.js`: 61 to 336; `tags.js`: 287 to 252; `note-summary.js`: 78 to 49. Larger controller splits remain outside this task.

Assignment counts include assignment/update expressions rooted at `state`, including nested fields and computed keys, and exclude initial object literal fields. Indirect mutations are reviewed separately; they are not counted as assignment expressions. The reproducible matching pattern is:

```python
r'\bstate(?:(?:\.\w+)|(?:\[[^\]\n]+\]))+\s*(?:=(?!=)|\+\+|--|\|\|=|&&=|\?\?=)'
```

The original indirect mutations included summary `unshift`/row replacement/`Object.assign`, pagination's aliased `notes.push`, active-note metadata `Object.assign`, tag-catalog row recency mutation and save-waiter `push`. Summary/page/metadata/catalog writes now belong to state operations. The save controller still pushes waiter callbacks and assigns its runner/unload promises because it owns their execution and resolution. Tests deliberately manipulate fixture state directly.

### Remaining direct assignments

- `notes.js`, 4: list-view preference and delete/autosave timer handles.
- `tags.js`, 4: tag-filter choices and sidebar expansion; filter changes immediately invalidate filtered query state.
- `save.js`, 12: timer handles, dirty comparison result, running queue promise and pending unload promise.
- `editor.js`, 5: canonical HTML, HTML mode and cancelling the editor's obsolete change-check handle.
- `app.js`, 3: manual-save indicator and canonical HTML source input.

These are simple controller-owned values or effect handles. Wrapping each in a setter would add indirection without enforcing additional invariants. Active-note, acknowledged-baseline and collection writes are centralized.

### Correctness findings and resolutions

- The selected ID previously changed before the target note loaded. A separate pending target now preserves active/selected consistency while retaining sidebar loading feedback.
- Normal save acknowledgements lacked the unload path's stale-editor guard. Draft generations now reject unrelated responses, including revisiting the same note, without discarding edits during an accepted save.
- Group rename completion could refresh away content typed during the rename request. Consecutive title/version metadata is applied without replacing editor content or locally edited title. Unknown version gaps retain conflict protection.
- A delayed delete response previously cleared whichever note was active at completion. Removal now resets only the target note/draft and ignores a changed confirmation target.
- Delete could overlap an existing save/create. It waits for the save queue, metadata write and pending unload promise, then re-reads the acknowledged target.
- Discarding an uncertain or replayed create could leave its server note behind. Deletion uses the stable draft hash even without an acknowledged note; deleting a nonexistent hash is safe under the existing contract.
- Deleted notes could return through delayed reads/pages/writes/default responses. Session tombstones exclude those hashes from application and selection.
- Old list responses could roll summary versions back. Page application retains known newer summaries, while server responses still determine filtered membership.
- Summary normalization previously retained the input tag array. It now copies tags; baseline and draft tag arrays are independent.
- Search result, cursor and loading writes were dispersed. Query generations and coordinated transitions now reject obsolete filtered pages and reset related fields together.
- Resets now clear obsolete timer references and queued force flags; callers cancel actual timers, while running promises and waiters remain alive until settlement.

Existing optimistic locking, conflict overwrite/cancel, serial save coalescing, four-second autosave, revision checks, stable create retries, create replay reconciliation, freshness checks and unload protections remain in place.

### Separate critical review

After migration, the review re-read the changed controllers and state operations against the preserved baseline, traced selection/save/replay/delete/rename interleavings, checked indirect array aliases, and compared the static import graphs.

Corrections made during review:

- Restricted active metadata application to its known fields and consecutive versions.
- Kept query-generation rejection ahead of rendering stale results/errors.
- Moved tag refresh/render effects after accepted save application, retaining the previous tags for aggregate refresh decisions.
- Replaced an obsolete unload boolean with its running promise so deletion can await a create.
- Preserved stable uncertain-create IDs through deletion and cancelled their timers before state reset.
- Removed unused `htmlModeDirty` and the obsolete saved-tag UI setter rather than retaining redundant state and wrappers.
- Kept HTML mode/canonical input as simple controller assignments after removing the unused second flag.

No new import cycle, framework, subscription mechanism, typing-time serialization, backend mutation or unrelated file removal was introduced.

### Files changed by this task

Modified frontend files:

- `public/app.js`
- `public/js/state.js`
- `public/js/notes.js`
- `public/js/save.js`
- `public/js/note-summary.js`
- `public/js/tags.js`
- `public/js/editor.js`
- `public/js/markdown-import.js`

Modified existing working-tree tests:

- `tests/browser-api.html`
- `tests/editor-write-races.html`

Modified documentation:

- `docs/project-overview.md`
- `docs/documentation-plan.md`
- `docs/public/js/browser-api.md`
- `docs/js/note-lifecycle.md`
- `docs/js/save-behavior.md`
- `docs/js/note-groups.md`
- `docs/js/tags-and-inspector.md`
- `docs/js/sharing-and-links.md`
- `docs/js/import-and-export.md`

Added:

- `public/js/tag-values.js`
- `tests/state-operations.mjs`
- `docs/public/js/state-management.md`
- `docs/js/state-centralization-review.md`

Removed: none. The pre-existing deletion of `pin-api.js`, backend/API edits, styling changes and other uncommitted work remain preserved. A diff against Git HEAD includes that earlier work; it should not be attributed to this task.

### Test results

Baseline:

- All 11 existing browser fixtures passed from an isolated snapshot of the original working tree.
- Existing app configuration and environment tests passed.

Final verification:

- `node --test tests/state-operations.mjs`: 22 tests passed without a browser or DOM shim.
- All 11 browser fixtures passed in headless Chrome: browser API, editor code, editor write races, autocomplete, group rename, note moves/drag-and-drop/undo, public code, subgroups, view mode, editor performance and PDF export.
- The race fixture grew from 29 to 42 explicit checks, covering normal save invalidation, pending selection, delete serialization/new selection, tombstones, edits during rename, import success/failure, cancelled search/cursors, pending unload create/discard, and uncertain create/discard.
- The existing performance fixture still verifies 100 typing events without serialization/cloning/parsing, one shared debounced snapshot, cached inspector metrics, one four-second autosave, undo, navigation flush and delayed edits.
- Additional synthetic full-shell checks passed at widths 1280, 950, 768 and 390 for pagination, retry, search/tag filtering and clearing; tag aggregate retry/edit/save/delete checks passed too.
- Real local application smoke test passed against the disposable database: create/manual save, four-second autosave, pin/unpin/version transitions, publish/default selection/removal/unpublish, switching with unsaved edits, delete and final empty draft reset.
- All nine existing PHP test scripts passed: app configuration, environment, database migrations, note transactions/concurrency, moves, group renames, previews, pagination and HTTP API integration. Database tests used a newly initialized MariaDB instance on port 13317 and its disposable databases. HTTP integration used a temporary app copy with test-only configuration.
- PHP syntax checks passed for 50 files; JavaScript syntax checks passed for all frontend modules. `git diff --check` passed.
- Static import traversal found no cycles before or after. Unaffected working-tree backend and style files matched the starting snapshot.

To reproduce the independent state tests, run the Node command above. To run browser fixtures, serve the repository locally and open each `tests/*.html` fixture; requests use synthetic fixture data. Database suites require a disposable instance and the documented `NOTES_TEST_*` environment values in each test. The additional browser automation used the host's existing Playwright installation; no package or lockfile was added to this repository.

## Edge Cases/Failure Modes

These checks establish behavior under deterministic delayed/failing requests and a local real API. Mobile coverage uses Chromium viewports and the existing mobile fixture, not physical devices or Safari. The Markdown fixture supplies a deterministic parser stub, and clipboard output is stubbed for browser automation. Native clipboard permissions, CDN availability and actual browser-close delivery remain environmental concerns; unload saves remain best effort.

Subsequent P2 work can split rendering/event setup from `notes.js` and formatting behavior from `toolbar.js` independently. A portable repository-level runner for the existing browser fixtures would make these regressions easier to execute in CI. Additional state modules are not warranted by the current application size.

## Related Files

- [State architecture](../public/js/state-management.md)
- [Browser API](../public/js/browser-api.md)
- [Note lifecycle](note-lifecycle.md)
- [Save behavior](save-behavior.md)
