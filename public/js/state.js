import { normalizeNote, noteToSummary, sortNotesByPinnedAndUpdated } from './note-summary.js';
import { normalizeTagList } from './tag-values.js';

// Auto-save configuration
export const AUTO_SAVE_DELAY_MS = 4000; // Delay in milliseconds before auto-saving after user stops typing

// Shared values stay flat for existing readers. Transitions below own related writes.
export function createInitialState() {
    return {
        currentNote: null,
        activeNoteEpoch: 0,
        pendingNoteHashId: null,
        selectedNoteHashId: null,
        // A client-generated ID for a draft that has not reached the server yet.
        // Keeping it stable makes a retry (including an unload fallback) idempotent.
        newNoteHashId: null,
        notes: [],
        searchResults: null,
        searchTerm: '',
        searchRevision: 0,
        isNotesQueryLoading: false,
        notesCursor: null,
        searchCursor: null,
        /** hash_id of the Default Published note (public.php with no id redirects here), or null */
        publicDefaultHashId: null,
        hasUnsavedChanges: false,
        savedTitle: '',
        savedContent: '',
        savedTags: [],
        currentTags: [],
        availableTags: [],
        activeTagFilters: [],
        showAllSidebarTags: false,
        originalVersion: null, // Store original version for conflict detection
        isIndicatorSaveInProgress: false,

        // Auto-save timer
        autoSaveTimer: null,
        changeCheckTimer: null,
        editRevision: 0,

        // Save queue state: prevents overlapping saves that could cause self-conflicts via optimistic locking.
        // The queue ensures only one save operation runs at a time, with subsequent saves queued and coalesced.
        saveQueue: {
            runnerPromise: null,            // Promise for the currently running save queue processor
            pending: false,                 // Whether a save is queued
            pendingShowFeedback: false,    // Whether the queued save should show feedback
            pendingForceOverwrite: false,  // Whether the queued save should force overwrite
            idleWaiters: []                // Promises waiting for the queue to become idle
        },

        // The pending keepalive promise also lets deletion wait for draft creation.
        unloadSavePromise: null,

        // List view: 'all' = flat list by date, 'groups' = group by title prefix
        listView: 'groups',

        // Editor state
        isHtmlMode: false,
        // In HTML mode, we show formatted HTML for readability but keep a canonical raw string
        // for saving/change detection to avoid false "unsaved" states caused by pretty-printing.
        htmlModeRawHtml: ''
    };
}

const state = createInitialState();
export default state;

export const isHtmlMode = () => state.isHtmlMode;

// Session tombstones prevent delayed reads/writes from resurrecting deleted notes.
const deletedNoteIds = new Set();

function applyBaseline(note) {
    state.savedTitle = note?.title || '';
    state.savedContent = note?.content || '';
    replaceSavedTags(note?.tags);
    state.originalVersion = note?.version != null ? Number(note.version) : null;
}

// Callers cancel the returned timer handles; state operations never run side effects.
export function resetDraftState() {
    const timers = { autoSaveTimer: state.autoSaveTimer, changeCheckTimer: state.changeCheckTimer };
    state.activeNoteEpoch++;
    state.currentNote = null;
    state.selectedNoteHashId = null;
    state.pendingNoteHashId = null;
    state.newNoteHashId = null;
    state.currentTags = [];
    state.hasUnsavedChanges = false;
    state.autoSaveTimer = null;
    state.changeCheckTimer = null;
    state.htmlModeRawHtml = '';
    applyBaseline(null);
    takeQueuedSave();
    return timers;
}

export function activateNote(note) {
    if (!note?.hash_id || deletedNoteIds.has(note.hash_id)) return false;
    resetDraftState();
    state.currentNote = normalizeNote(note);
    state.selectedNoteHashId = note.hash_id;
    replaceDraftTags(note.tags);
    applyBaseline(note);
    updateNoteSummary(note);
    return true;
}

export function beginNoteSelection(hashId) {
    if (deletedNoteIds.has(hashId)) return false;
    state.pendingNoteHashId = hashId;
    return true;
}

export function finishNoteSelection() {
    state.pendingNoteHashId = null;
}

export function markDraftChanged() {
    state.editRevision++;
    state.hasUnsavedChanges = true;
}

// Identity includes a generation so A -> B -> A cannot accept an old A response.
export function captureDraftIdentity() {
    return { epoch: state.activeNoteEpoch, hashId: state.currentNote?.hash_id || null,
        draftId: state.newNoteHashId, version: state.originalVersion };
}

export function isCurrentDraft(identity) {
    return identity.epoch === state.activeNoteEpoch
        && identity.hashId === (state.currentNote?.hash_id || null)
        && (identity.hashId !== null || identity.draftId === state.newNoteHashId);
}

export function retainDraftIdentity(hashId) {
    state.newNoteHashId ||= hashId;
    return state.newNoteHashId;
}

// The acknowledged baseline advances even when the editor has newer local edits.
// A replay is reconciled by save.js, using version 1 for the follow-up conflict check.
export function applySavedNote(note, identity, revision) {
    if (!isCurrentDraft(identity) || deletedNoteIds.has(note?.hash_id)
        || note?.hash_id !== (identity.hashId || identity.draftId)
        || (state.originalVersion != null && Number(note.version) < state.originalVersion)) return false;
    state.currentNote = normalizeNote(note);
    state.selectedNoteHashId = note.hash_id;
    state.newNoteHashId = null;
    applyBaseline(note);
    updateNoteSummary(note);
    if (revision === state.editRevision && note.draft_replayed !== true) {
        replaceDraftTags(note.tags);
        state.hasUnsavedChanges = false;
    }
    return true;
}

export function replaceDraftTags(tags) { state.currentTags = normalizeTagList(tags); }
function replaceSavedTags(tags) { state.savedTags = normalizeTagList(tags); }
export function replaceAvailableTags(tags) {
    state.availableTags = tags.map(item => ({ tag: item.tag, count: item.count, lastUsedAt: item.last_used }));
}
export function touchAvailableTags(note) {
    state.availableTags = state.availableTags.map(item => state.savedTags.includes(item.tag)
        && note.updated_at > item.lastUsedAt ? { ...item, lastUsedAt: note.updated_at } : item);
}

function sortCollections() {
    state.notes = sortNotesByPinnedAndUpdated(state.notes);
    if (state.searchResults) state.searchResults = sortNotesByPinnedAndUpdated(state.searchResults);
}

export function updateNoteSummary(note) {
    if (deletedNoteIds.has(note.hash_id)) return;
    const summary = noteToSummary(note);
    const upsert = (list, insert) => {
        const index = list.findIndex(row => row.hash_id === summary.hash_id);
        if (index < 0) { if (insert) list.unshift(summary); }
        else if (summary.version == null || list[index].version == null || summary.version >= list[index].version) {
            list[index] = summary;
        }
    };
    upsert(state.notes, true);
    // Only the server determines membership of the active filtered query.
    if (state.searchResults) upsert(state.searchResults, false);
    sortCollections();
}

export function patchNoteSummaries(hashId, fields, { onlyNewer = false } = {}) {
    if (deletedNoteIds.has(hashId)) return;
    for (const list of [state.notes, state.searchResults]) {
        const index = list?.findIndex(row => row.hash_id === hashId) ?? -1;
        if (index >= 0 && (!onlyNewer || fields.version > list[index].version)) {
            list[index] = noteToSummary({ ...list[index], ...fields });
        }
    }
}

// Metadata never copies server content or tags over the local draft/baseline.
export function applyNoteMetadata(hashId, fields, expectedVersion) {
    fields = Object.fromEntries(Object.entries(fields).filter(([key]) =>
        ['title', 'version', 'updated_at', 'is_pinned'].includes(key)));
    patchNoteSummaries(hashId, fields, { onlyNewer: true });
    sortCollections();
    if (deletedNoteIds.has(hashId) || state.currentNote?.hash_id !== hashId
        || state.originalVersion !== expectedVersion || Number(fields.version) !== expectedVersion + 1) return false;
    state.currentNote = { ...state.currentNote, ...fields };
    if ('title' in fields) state.savedTitle = fields.title;
    state.originalVersion = Number(fields.version);
    return true;
}

export function applyPinState(note) {
    const fields = { is_pinned: Number(note.is_pinned) === 1 ? 1 : 0,
        updated_at: note.updated_at, version: Number(note.version) };
    patchNoteSummaries(note.hash_id, fields, { onlyNewer: true });
    sortCollections();
    if (deletedNoteIds.has(note.hash_id) || state.currentNote?.hash_id !== note.hash_id
        || fields.version <= state.originalVersion) return 'unrelated';
    if (state.originalVersion != null && fields.version === state.originalVersion + 1) {
        applyNoteMetadata(note.hash_id, fields, state.originalVersion);
        return 'applied';
    }
    state.currentNote = { ...state.currentNote, is_pinned: fields.is_pinned };
    return 'stale';
}

export function applySharingState(hashId, note, action) {
    if (deletedNoteIds.has(hashId)) return;
    const fields = { public_token: note.public_token, is_published: note.is_published };
    if (state.currentNote?.hash_id === hashId) state.currentNote = { ...state.currentNote, ...fields };
    patchNoteSummaries(hashId, fields);
    if (action === 'disable' && state.publicDefaultHashId === hashId) state.publicDefaultHashId = null;
}

export function applyGroupRename(notes) {
    let activeResult = 'unrelated';
    for (const note of notes) {
        const fields = { title: note.title, version: Number(note.version),
            ...(note.updated_at ? { updated_at: note.updated_at } : {}) };
        patchNoteSummaries(note.hash_id, fields, { onlyNewer: true });
        if (state.currentNote?.hash_id === note.hash_id && fields.version > state.originalVersion) {
            activeResult = applyNoteMetadata(note.hash_id, fields, state.originalVersion) ? 'applied' : 'stale';
        }
    }
    sortCollections();
    return activeResult;
}

export function removeNote(hashId, publicDefaultHashId = null) {
    deletedNoteIds.add(hashId);
    state.notes = state.notes.filter(note => note.hash_id !== hashId);
    if (state.searchResults) state.searchResults = state.searchResults.filter(note => note.hash_id !== hashId);
    if (state.publicDefaultHashId === hashId) state.publicDefaultHashId = publicDefaultHashId;
    if (state.pendingNoteHashId === hashId) finishNoteSelection();
    const wasActive = state.currentNote?.hash_id === hashId
        || (!state.currentNote && state.newNoteHashId === hashId);
    if (wasActive) resetDraftState();
    return wasActive;
}

export function resetSearchState({ searchTerm = '' } = {}) {
    state.searchRevision++;
    state.searchTerm = searchTerm;
    state.searchResults = null;
    state.searchCursor = null;
    state.isNotesQueryLoading = false;
}

export function beginSearch(searchTerm) {
    resetSearchState({ searchTerm: String(searchTerm).trim() });
    state.isNotesQueryLoading = true;
    return state.searchRevision;
}

export function applyNotesPage(notes, cursor, { filtered = false, append = false, queryRevision = state.searchRevision } = {}) {
    if (filtered && queryRevision !== state.searchRevision) return false;
    const key = filtered ? 'searchResults' : 'notes';
    // A read started before a save/pin/move may contain an older version.
    const known = new Map([...state.notes, ...(state.searchResults || [])].map(note => [note.hash_id, note]));
    const rows = notes.filter(note => !deletedNoteIds.has(note.hash_id)).map(note => {
        const existing = known.get(note.hash_id);
        return noteToSummary(existing?.version > Number(note.version) ? existing : note);
    });
    const previous = append ? state[key] || [] : [];
    const seen = new Set(previous.map(note => note.hash_id));
    state[key] = sortNotesByPinnedAndUpdated([...previous, ...rows.filter(note => {
        if (seen.has(note.hash_id)) return false;
        seen.add(note.hash_id);
        return true;
    })]);
    if (filtered) {
        state.searchCursor = cursor;
        state.isNotesQueryLoading = false;
    } else state.notesCursor = cursor;
    return true;
}

export function applyPublicDefault(hashId) {
    state.publicDefaultHashId = deletedNoteIds.has(hashId) ? null : hashId;
}

export function applyNotesList({ notes, nextCursor, publicDefaultHashId }) {
    applyNotesPage(notes, nextCursor);
    applyPublicDefault(publicDefaultHashId);
}

// Promise creation, runner execution and waiter resolution belong to save.js.
export function queueSave(showFeedback, forceOverwrite) {
    state.saveQueue.pending = true;
    state.saveQueue.pendingShowFeedback ||= Boolean(showFeedback);
    state.saveQueue.pendingForceOverwrite ||= Boolean(forceOverwrite);
}

export function takeQueuedSave() {
    const next = { showFeedback: state.saveQueue.pendingShowFeedback,
        forceOverwrite: state.saveQueue.pendingForceOverwrite };
    state.saveQueue.pending = false;
    state.saveQueue.pendingShowFeedback = false;
    state.saveQueue.pendingForceOverwrite = false;
    return next;
}

export function takeSaveWaiters() {
    const waiters = state.saveQueue.idleWaiters;
    state.saveQueue.idleWaiters = [];
    return waiters;
}

export function reconcileReplayedDraft(showFeedback) {
    state.originalVersion = 1;
    queueSave(showFeedback, false);
    state.saveQueue.pendingForceOverwrite = false;
}
