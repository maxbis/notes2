// Run with: node --test tests/state-operations.mjs
// Server summaries include preview, so these tests need neither a browser nor a DOM shim.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import state, {
    createInitialState, activateNote, resetDraftState, beginNoteSelection, finishNoteSelection,
    markDraftChanged, retainDraftIdentity, captureDraftIdentity, isCurrentDraft, applySavedNote,
    replaceDraftTags, replaceAvailableTags, touchAvailableTags, updateNoteSummary,
    applyNoteMetadata, applyPinState, applySharingState, applyPublicDefault, applyGroupRename, removeNote,
    beginSearch, resetSearchState, applyNotesPage, applyNotesList,
    queueSave, takeQueuedSave, takeSaveWaiters, reconcileReplayedDraft
} from '../public/js/state.js';

let serial = 0;
const note = (fields = {}) => ({ hash_id: `fixture-${++serial}`, title: 'ROC.Title',
    content: '<p>Saved</p>', preview: 'Saved', tags: ['old'], is_pinned: 0,
    version: 1, updated_at: '2026-12-01T10:00:00Z', ...fields });
beforeEach(() => Object.assign(state, createInitialState()));

test('initial state has independent arrays and queue objects', () => {
    const other = createInitialState();
    assert.equal(state.currentNote, null);
    assert.equal(state.selectedNoteHashId, null);
    assert.equal(state.hasUnsavedChanges, false);
    assert.notEqual(state.notes, other.notes);
    assert.notEqual(state.saveQueue.idleWaiters, other.saveQueue.idleWaiters);
});

test('activation sets selection, acknowledged baseline and independent tags together', () => {
    const source = note({ version: '4', tags: ['OLD', 'old'] });
    assert.equal(activateNote(source), true);
    assert.equal(state.selectedNoteHashId, source.hash_id);
    assert.equal(state.savedContent, source.content);
    assert.equal(state.originalVersion, 4);
    assert.deepEqual(state.currentTags, ['old']);
    source.tags.push('external mutation');
    state.currentTags.push('local mutation');
    assert.deepEqual(state.savedTags, ['old']);
    assert.deepEqual(state.currentNote.tags, ['OLD', 'old']);
    assert.equal('content' in state.notes[0], false);
});

test('pending selection leaves active and selected note consistent', () => {
    const source = note(); activateNote(source);
    beginNoteSelection('next');
    assert.equal(state.pendingNoteHashId, 'next');
    assert.equal(state.selectedNoteHashId, state.currentNote.hash_id);
    finishNoteSelection();
    assert.equal(state.pendingNoteHashId, null);
});

test('new draft reset clears obsolete references and queued force while retaining live runner', () => {
    activateNote(note());
    const identity = captureDraftIdentity();
    const runner = Promise.resolve();
    state.saveQueue.runnerPromise = runner;
    state.autoSaveTimer = 17; state.changeCheckTimer = 23;
    queueSave(true, true); markDraftChanged();
    const timers = resetDraftState();
    assert.deepEqual(timers, { autoSaveTimer: 17, changeCheckTimer: 23 });
    for (const key of ['currentNote', 'selectedNoteHashId', 'pendingNoteHashId', 'newNoteHashId',
        'originalVersion', 'autoSaveTimer', 'changeCheckTimer']) assert.equal(state[key], null, key);
    assert.deepEqual(state.currentTags, []); assert.deepEqual(state.savedTags, []);
    assert.equal(state.savedContent, ''); assert.equal(state.hasUnsavedChanges, false);
    assert.equal(state.saveQueue.pending, false);
    assert.equal(state.saveQueue.pendingForceOverwrite, false);
    assert.equal(state.saveQueue.runnerPromise, runner);
    assert.equal(isCurrentDraft(identity), false);
});

test('successful save advances baseline and version with independent editor tags', () => {
    const source = note(); activateNote(source); markDraftChanged();
    const identity = captureDraftIdentity();
    const saved = { ...source, title: 'Saved title', content: '<p>Latest</p>', version: 2, tags: ['new'] };
    assert.equal(applySavedNote(saved, identity, state.editRevision), true);
    assert.equal(state.savedTitle, saved.title); assert.equal(state.savedContent, saved.content);
    assert.equal(state.originalVersion, 2); assert.equal(state.hasUnsavedChanges, false);
    assert.deepEqual(state.currentTags, ['new']);
    state.currentTags.push('unsaved'); assert.deepEqual(state.savedTags, ['new']);
});

test('failed requests require no state transition and preserve stable retry identity', () => {
    resetDraftState(); markDraftChanged(); replaceDraftTags(['local']);
    assert.equal(retainDraftIdentity('stable-id'), 'stable-id');
    const before = structuredClone(state);
    // The controller catches the rejection without acknowledging a save.
    assert.equal(retainDraftIdentity('another-id'), 'stable-id');
    assert.deepEqual(state, before);
});

test('save acknowledgement preserves edits and tags made during the request', () => {
    const source = note(); activateNote(source); markDraftChanged();
    const identity = captureDraftIdentity(), revision = state.editRevision;
    replaceDraftTags(['typed-later']); markDraftChanged();
    assert.equal(applySavedNote({ ...source, version: 2 }, identity, revision), true);
    assert.equal(state.savedContent, source.content);
    assert.deepEqual(state.savedTags, ['old']);
    assert.deepEqual(state.currentTags, ['typed-later']);
    assert.equal(state.hasUnsavedChanges, true);
});

test('replayed create keeps newer local tags and queues a version-one conflict check', () => {
    retainDraftIdentity('replay-id'); replaceDraftTags(['local']); markDraftChanged();
    const identity = captureDraftIdentity();
    assert.equal(applySavedNote(note({ hash_id: 'replay-id', version: 7, draft_replayed: true }),
        identity, state.editRevision), true);
    assert.equal(state.hasUnsavedChanges, true);
    assert.deepEqual(state.currentTags, ['local']); assert.equal(state.originalVersion, 7);
    queueSave(false, true); reconcileReplayedDraft(true);
    assert.equal(state.originalVersion, 1);
    assert.deepEqual(takeQueuedSave(), { showFeedback: true, forceOverwrite: false });
});

test('late saves cannot overwrite a different note or a later visit to the same note', () => {
    const first = note(), second = note(); activateNote(first);
    const identity = captureDraftIdentity(); activateNote(second);
    assert.equal(applySavedNote({ ...first, version: 2 }, identity, 0), false);
    activateNote(first);
    assert.equal(applySavedNote({ ...first, version: 2 }, identity, 0), false);
    assert.equal(state.originalVersion, 1);
});

test('older save responses cannot roll back acknowledged versions', () => {
    const source = note({ version: 5 }); activateNote(source);
    assert.equal(applySavedNote({ ...source, version: 4 }, captureDraftIdentity(), 0), false);
    assert.equal(state.originalVersion, 5);
});

test('metadata accepts only known consecutive changes and never replaces saved content or draft tags', () => {
    const source = note(); activateNote(source); replaceDraftTags(['local']); markDraftChanged();
    assert.equal(applyNoteMetadata(source.hash_id, {
        title: 'Work.Title', version: 2, content: 'must not copy', tags: ['must not copy']
    }, 1), true);
    assert.equal(state.savedTitle, 'Work.Title'); assert.equal(state.originalVersion, 2);
    assert.equal(state.currentNote.content, source.content); assert.equal(state.savedContent, source.content);
    assert.deepEqual(state.currentTags, ['local']); assert.deepEqual(state.savedTags, ['old']);
    assert.equal(state.hasUnsavedChanges, true);
    assert.equal(applyNoteMetadata(source.hash_id, { title: 'Gap', version: 5 }, 2), false);
    assert.equal(state.savedTitle, 'Work.Title'); assert.equal(state.originalVersion, 2);
});

test('pins update ordering while version gaps preserve optimistic locking', () => {
    const first = note(), second = note(); activateNote(first); updateNoteSummary(second);
    assert.equal(applyPinState({ ...first, is_pinned: '1', version: 2 }), 'applied');
    assert.equal(state.originalVersion, 2); assert.equal(state.notes[0].hash_id, first.hash_id);
    assert.equal(applyPinState({ ...first, is_pinned: 0, version: 5 }), 'stale');
    assert.equal(state.originalVersion, 2); assert.equal(state.currentNote.version, 2);
    assert.equal(applyPinState({ ...second, is_pinned: 1, version: 2 }), 'unrelated');
    assert.equal(state.currentNote.hash_id, first.hash_id);
});

test('sharing updates its own note and default without replacing another active note', () => {
    const first = note(), second = note(); activateNote(first); activateNote(second);
    state.publicDefaultHashId = first.hash_id;
    applySharingState(first.hash_id, { public_token: null, is_published: 0 }, 'disable');
    assert.equal(state.publicDefaultHashId, null);
    assert.equal(state.currentNote.hash_id, second.hash_id);
    applySharingState(second.hash_id, { public_token: 'public', is_published: 1 }, 'publish');
    assert.equal(state.currentNote.public_token, 'public');
    assert.equal(state.savedContent, second.content);
});

test('search results reject obsolete query generations and reset cursors together', () => {
    const oldQuery = beginSearch('old'); const newQuery = beginSearch('new');
    assert.equal(applyNotesPage([note()], 'old-cursor', { filtered: true, queryRevision: oldQuery }), false);
    assert.equal(state.searchResults, null); assert.equal(state.isNotesQueryLoading, true);
    const source = note();
    assert.equal(applyNotesPage([source], 'next', { filtered: true, queryRevision: newQuery }), true);
    assert.equal(state.searchResults[0].hash_id, source.hash_id);
    assert.equal(state.searchCursor, 'next'); assert.equal(state.isNotesQueryLoading, false);
    resetSearchState(); assert.equal(state.searchResults, null); assert.equal(state.searchCursor, null);
});

test('pages deduplicate summaries and updates do not add unrelated search results', () => {
    const first = note(), second = note();
    applyNotesList({ notes: [first], nextCursor: 'base', publicDefaultHashId: first.hash_id });
    applyNotesPage([first, second, second], null, { append: true });
    assert.equal(state.notes.length, 2); assert.equal(state.notesCursor, null);
    beginSearch('query'); applyNotesPage([first], null, { filtered: true });
    updateNoteSummary({ ...second, version: 2 });
    assert.equal(state.searchResults.length, 1);
    assert.equal(state.notes.every(row => !('content' in row)), true);
});

test('group rename advances only known metadata and preserves an unsaved draft', () => {
    const source = note(); activateNote(source); markDraftChanged(); replaceDraftTags(['local']);
    assert.equal(applyGroupRename([{ ...source, title: 'School.Title', version: 2 }]), 'applied');
    assert.equal(state.savedTitle, 'School.Title'); assert.equal(state.originalVersion, 2);
    assert.equal(state.savedContent, source.content); assert.equal(state.hasUnsavedChanges, true);
    assert.deepEqual(state.currentTags, ['local']);
    assert.equal(applyGroupRename([{ ...source, title: 'Remote.Title', version: 5 }]), 'stale');
    assert.equal(state.originalVersion, 2);
});

test('tag catalog recency and normalized draft tags do not alias server arrays', () => {
    const tags = [' A ', 'a', 'B']; replaceDraftTags(tags); tags.push('outside');
    assert.deepEqual(state.currentTags, ['a', 'b']);
    activateNote(note());
    const rows = [{ tag: 'old', count: 1, last_used: '2026-01-01' }];
    replaceAvailableTags(rows); touchAvailableTags({ updated_at: '2026-12-01' });
    assert.equal(state.availableTags[0].lastUsedAt, '2026-12-01');
    assert.equal(rows[0].last_used, '2026-01-01');
});

test('queue coalesces feedback and force flags and detaches waiters', () => {
    queueSave(false, true); queueSave(true, false);
    assert.deepEqual(takeQueuedSave(), { showFeedback: true, forceOverwrite: true });
    assert.equal(state.saveQueue.pending, false);
    const waiter = { resolve() {} }; state.saveQueue.idleWaiters.push(waiter);
    assert.deepEqual(takeSaveWaiters(), [waiter]); assert.deepEqual(state.saveQueue.idleWaiters, []);
});

test('deletion resets the active draft and blocks stale reads, writes and list responses', () => {
    const source = note(); activateNote(source);
    const identity = captureDraftIdentity(); state.publicDefaultHashId = source.hash_id;
    beginSearch('query'); applyNotesPage([source], null, { filtered: true });
    assert.equal(removeNote(source.hash_id), true);
    assert.equal(state.currentNote, null); assert.equal(state.selectedNoteHashId, null);
    assert.equal(state.publicDefaultHashId, null); assert.equal(state.notes.length, 0);
    assert.equal(state.searchResults.length, 0);
    assert.equal(activateNote(source), false); assert.equal(beginNoteSelection(source.hash_id), false);
    assert.equal(applySavedNote({ ...source, version: 2 }, identity, 0), false);
    updateNoteSummary(source); applyNotesPage([source], null);
    assert.equal(state.notes.length, 0);
});

test('delayed pages cannot roll summaries back behind acknowledged saves', () => {
    const source = note(); activateNote(source);
    updateNoteSummary({ ...source, title: 'Latest', version: 3 });
    applyNotesPage([source], null);
    assert.equal(state.notes[0].version, 3); assert.equal(state.notes[0].title, 'Latest');
});

test('late default-publication responses cannot restore a deleted default', () => {
    const source = note(); activateNote(source); removeNote(source.hash_id);
    applyPublicDefault(source.hash_id); assert.equal(state.publicDefaultHashId, null);
    applyNotesList({ notes: [source], nextCursor: null, publicDefaultHashId: source.hash_id });
    assert.equal(state.publicDefaultHashId, null); assert.equal(state.notes.length, 0);
});

test('removing an uncertain create identity resets the local draft too', () => {
    retainDraftIdentity('uncertain-deleted-id'); markDraftChanged();
    assert.equal(removeNote('uncertain-deleted-id'), true);
    assert.equal(state.newNoteHashId, null); assert.equal(state.hasUnsavedChanges, false);
});
