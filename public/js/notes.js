import { noteInGroupPath } from './note-groups.js';
import { initNoteMoves } from './note-moves.js';
import { initGroupRename } from './note-rename.js';
// Note lifecycle: selection, create, delete, pin, rename, and freshness.
import state, { AUTO_SAVE_DELAY_MS, activateNote, resetDraftState, beginNoteSelection, finishNoteSelection,
    updateNoteSummary, applyNoteMetadata, applyPinState, applyGroupRename, removeNote } from './state.js';
import { ApiError, deleteNote as requestDeleteNote, getNote, getNoteVersion, moveNote, setPinned, restoreNoteVersion } from './api.js';
import { setViewMode } from './view-mode.js';
import { setEditorHtml, setHtmlMode } from './editor.js';
import { updateUnsavedIndicator, updateNoteStatus } from './indicators.js';
import { showDeleteConfirmDialog } from './modals.js';
import { refreshAvailableTags, setCurrentTags } from './tags.js';
import { renderInspector } from './inspector.js';
import { normalizePinnedFlag } from './note-summary.js';
import { applySearchHighlights } from './search-highlights.js';
import {
    currentSearchTerm, hasServerFilters, remapCollapsedGroups, renderNotesList
} from './notes-list.js';
import {
    loadNotesPage, refreshNotesView, resetPageRequest
} from './notes-query.js';

export { renderNotesList } from './notes-list.js';
export { filterNotes, refreshNotesView, setupListViewTabs } from './notes-query.js';

// Dependencies that will be injected
let saveNote = null;
let hideNotesSidebarForEditing = null;
let showModal = null;

const FRESHNESS_CHECK_THROTTLE_MS = 5000;
const FRESHNESS_CHECK_INTERVAL_MS = 60000;
// Must be block HTML: bare text in a contenteditable breaks Enter (insertParagraph); see editor.js EMPTY_EDITOR_HTML.
const DEFAULT_NEW_NOTE_CONTENT = '<p>empty note</p>';
let lastFreshnessCheck = 0;
let freshnessIntervalId = null;
let noteSelectionController = null;
let noteSelectionSequence = 0;
const pendingMetadataUpdates = new Map();

export function getPendingMetadataUpdate(hashId) {
    return pendingMetadataUpdates.get(hashId);
}

// Fetch another note without selecting it or touching the editor's draft/timers.
// Actions on the open note retain the normal save and identity safeguards.
export async function getNoteForAction(hashId) {
    const pending = getPendingMetadataUpdate(hashId);
    if (pending) await pending;
    if (state.currentNote?.hash_id === hashId) {
        const identity = state.activeNoteEpoch;
        if (state.pendingNoteHashId) return null;
        if (state.hasUnsavedChanges || state.saveQueue.runnerPromise) {
            if (!await saveNote(false)) return null;
        }
        if (identity !== state.activeNoteEpoch || state.currentNote?.hash_id !== hashId
            || state.hasUnsavedChanges || state.pendingNoteHashId) return null;
        return state.currentNote;
    }
    if (!state.notes.some(note => note.hash_id === hashId)
        && !state.searchResults?.some(note => note.hash_id === hashId)) return null;
    const note = await getNote(hashId);
    if (note?.hash_id !== hashId) throw new Error('Invalid note response');
    // A user may have selected this note while the read was in flight.
    if (state.currentNote?.hash_id === hashId) return getNoteForAction(hashId);
    return note;
}

export function updatePinButtons(note = null) {
    const isPinned = normalizePinnedFlag(note) === 1;
    const label = isPinned ? 'Unpin' : 'Pin';
    ['pinNoteBtn', 'pinNoteBtnMobile', 'pinNoteBtnInspector'].forEach((id) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.disabled = !note || pendingMetadataUpdates.has(note.hash_id);
        const labelElement = btn.querySelector('.inspector-action-label') || btn;
        labelElement.textContent = label;
        if (id === 'pinNoteBtnInspector') btn.setAttribute('aria-pressed', String(isPinned));
        btn.setAttribute('aria-label', note ? `${label} this note` : 'No note selected');
        btn.setAttribute('title', note ? `${label} this note` : 'No note selected');
    });
}

function setEditorLoading(isLoading) {
    const title = document.getElementById('noteTitle');
    const editor = document.getElementById('noteContent');
    const htmlEditor = document.getElementById('noteContentHtml');
    const editorShell = editor?.closest('.editor-container') || editor?.parentElement;

    if (title) title.disabled = isLoading;
    if (editor) editor.setAttribute('contenteditable', isLoading ? 'false' : 'true');
    if (htmlEditor) htmlEditor.disabled = isLoading;
    if (editorShell) editorShell.setAttribute('aria-busy', isLoading ? 'true' : 'false');
}

function getRequestedNoteHashId() {
    try {
        return new URLSearchParams(window.location.search).get('note') || '';
    } catch {
        return '';
    }
}

function syncCurrentNoteToUrl(hashId) {
    try {
        const url = new URL(window.location.href);
        if (hashId) {
            url.searchParams.set('note', hashId);
        } else {
            url.searchParams.delete('note');
        }
        window.history.replaceState({}, '', url.toString());
    } catch {
        // Ignore history/url sync issues.
    }
}

export function initNotes(deps) {
    saveNote = deps.saveNote;
    hideNotesSidebarForEditing = deps.hideNotesSidebarForEditing;
    showModal = deps.showModal;
    initNoteMoves(renameNote, {
        ...deps.noteActions,
        togglePin: togglePinnedForNote,
        deleteNote: deleteNoteById
    });
    initGroupRename({
        showModal: (...args) => showModal?.(...args),
        prepareRename: prepareGroupRename,
        finishRename: finishGroupRename
    });
}

async function prepareGroupRename(path) {
    const current = state.currentNote;
    if (!current || !noteInGroupPath(current.title, path)) return true;
    if (noteSelectionController || getPendingMetadataUpdate(current.hash_id)) {
        alert('Wait for the note to finish loading or saving.');
        return false;
    }
    if (state.hasUnsavedChanges || state.saveQueue.runnerPromise) {
        if (!await saveNote(false) || state.hasUnsavedChanges) {
            alert('Finish saving this note before renaming its group.');
            return false;
        }
    }
    return true;
}

async function finishGroupRename(fromPath, toPath, notes) {
    remapCollapsedGroups(fromPath, toPath);
    const currentId = state.currentNote?.hash_id;
    const currentAffected = currentId && (
        noteInGroupPath(state.currentNote.title, fromPath)
        || notes.some(note => note.hash_id === currentId)
    );
    const previousSavedTitle = state.savedTitle;
    const result = applyGroupRename(notes);
    if (result === 'applied') {
        const input = document.getElementById('noteTitle');
        if (input.value.trim() === previousSavedTitle) input.value = state.savedTitle;
        updateNoteStatus();
        renderInspector();
    } else if (result === 'stale') showStaleBanner();
    if (hasServerFilters()) await refreshNotesView();
    else await loadNotes();
    if (currentAffected && result === 'stale' && !state.hasUnsavedChanges
        && state.currentNote?.hash_id === currentId) await refreshCurrentNote();
}

function showStaleBanner() {
    const banner = document.getElementById('staleBanner');
    if (banner) banner.hidden = false;
}

function hideStaleBanner() {
    const banner = document.getElementById('staleBanner');
    if (banner) banner.hidden = true;
}

export async function checkFreshness() {
    const hashId = state.currentNote?.hash_id;
    if (!hashId || noteSelectionController || getPendingMetadataUpdate(hashId)) return;
    const selection = noteSelectionSequence;

    const now = Date.now();
    if (now - lastFreshnessCheck < FRESHNESS_CHECK_THROTTLE_MS) return;
    lastFreshnessCheck = now;

    try {
        const data = await getNoteVersion(hashId);
        if (selection !== noteSelectionSequence || state.currentNote?.hash_id !== hashId
            || getPendingMetadataUpdate(hashId)) return;
        if (data?.version != null) {
            const serverVersion = Number(data.version);
            const localVersion = state.originalVersion != null ? Number(state.originalVersion) : null;
            if (serverVersion > localVersion) {
                if (!state.hasUnsavedChanges) {
                    await refreshCurrentNote();
                } else {
                    showStaleBanner();
                }
            } else {
                hideStaleBanner();
            }
        }
    } catch (error) {
        console.error('Error checking freshness:', error);
    }
}

export function setupStaleBannerHandlers() {
    const banner = document.getElementById('staleBanner');
    if (!banner) return;

    const refreshBtn = banner.querySelector('.stale-banner-refresh');
    const dismissBtn = banner.querySelector('.stale-banner-dismiss');

    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            const hashId = state.currentNote?.hash_id;
            const confirmed = showModal
                ? await showModal(
                    'Discard changes?',
                    'Refreshing will replace your unsaved changes with the version from the server.',
                    'Refresh',
                    'Cancel'
                )
                : true;
            if (confirmed && state.currentNote?.hash_id === hashId) await refreshCurrentNote();
        });
    }

    if (dismissBtn) {
        dismissBtn.addEventListener('click', () => hideStaleBanner());
    }
}

export function startFreshnessInterval() {
    stopFreshnessInterval();
    freshnessIntervalId = setInterval(checkFreshness, FRESHNESS_CHECK_INTERVAL_MS);
}

export function stopFreshnessInterval() {
    if (freshnessIntervalId) {
        clearInterval(freshnessIntervalId);
        freshnessIntervalId = null;
    }
}

export async function loadNotes() {
    const result = await loadNotesPage();
    if (!result?.ready) return;
    updatePinButtons(state.currentNote);
    if (state.notes.length > 0 && !state.currentNote) {
        const requestedHashId = getRequestedNoteHashId();
        await selectNote(requestedHashId || state.notes[0].hash_id);
    }
}

// Timer cancellation is an effect owned by the lifecycle controller.
function cancelDraftTimers() {
    clearTimeout(state.autoSaveTimer);
    clearTimeout(state.changeCheckTimer);
}

function displayLoadedNote(note, highlightTerm) {
    cancelDraftTimers();
    if (!activateNote(note)) return false;
    const normalizedNote = state.currentNote;
    const title = normalizedNote.title || '';
    const content = normalizedNote.content || '';

    document.getElementById('noteTitle').value = title;
    setEditorHtml(content);
    if (highlightTerm !== undefined) applySearchHighlights(highlightTerm, { scrollToFirst: true });
    setCurrentTags(normalizedNote.tags || []);
    hideStaleBanner();
    updateUnsavedIndicator();
    updatePinButtons(normalizedNote);

    updateNoteStatus();
    renderInspector();
    return true;
}

export function applyHistoryRestore(note, hashId) {
    updateNoteSummary(note);
    if (state.currentNote?.hash_id === hashId) {
        if (state.hasUnsavedChanges) {
            showStaleBanner();
        } else {
            displayLoadedNote(note);
        }
    }
    void refreshAvailableTags();
    refreshNotesView();
    return true;
}

export async function restoreNoteHistoryVersion(hashId, versionId, expectedVersion) {
    const previous = getPendingMetadataUpdate(hashId);
    if (previous) await previous;
    if (state.currentNote?.hash_id === hashId && (state.hasUnsavedChanges || state.pendingNoteHashId)) {
        throw new Error('Finish saving this note before restoring a version.');
    }
    const pending = (async () => {
        const note = await restoreNoteVersion(hashId, versionId, expectedVersion);
        if (note?.hash_id !== hashId || Number(note.version) !== expectedVersion + 1) {
            throw new Error('Unexpected restore response. Reopen history to check the note.');
        }
        applyHistoryRestore(note, hashId);
        return note;
    })();
    const settled = pending.catch(() => {});
    pendingMetadataUpdates.set(hashId, settled);
    try {
        return await pending;
    } finally {
        if (pendingMetadataUpdates.get(hashId) === settled) pendingMetadataUpdates.delete(hashId);
    }
}

export async function selectNote(hashId, { highlightTerm = '' } = {}) {
    const targetHashId = String(hashId || '');
    if (!targetHashId) return;

    const requestSequence = ++noteSelectionSequence;
    if (state.hasUnsavedChanges) {
        if (!await saveNote(false) || state.hasUnsavedChanges) return;
    }
    if (requestSequence !== noteSelectionSequence) return;

    if (noteSelectionController) noteSelectionController.abort();
    noteSelectionController = new AbortController();
    if (!beginNoteSelection(targetHashId)) {
        noteSelectionController = null;
        return;
    }
    setEditorLoading(true);
    renderNotesList(currentSearchTerm());

    try {
        const pendingMetadata = getPendingMetadataUpdate(targetHashId);
        if (pendingMetadata) await pendingMetadata;
        if (requestSequence !== noteSelectionSequence) return;

        const note = await getNote(targetHashId, noteSelectionController.signal);
        if (requestSequence !== noteSelectionSequence) return;

        if (note?.hash_id !== targetHashId) throw new Error('Invalid note response');
        if (!displayLoadedNote(note, highlightTerm || currentSearchTerm())) return;
        syncCurrentNoteToUrl(targetHashId);
        renderNotesList(currentSearchTerm());

        if (hideNotesSidebarForEditing) hideNotesSidebarForEditing();
    } catch (error) {
        if (error?.name === 'AbortError' || requestSequence !== noteSelectionSequence) return;
        console.error('Error loading note:', error);
        finishNoteSelection();
        renderNotesList(currentSearchTerm());

        if (!state.currentNote && state.notes[0]?.hash_id && state.notes[0].hash_id !== targetHashId) {
            await selectNote(state.notes[0].hash_id);
        } else {
            alert('Could not load this note. Please try again.');
        }
    } finally {
        if (requestSequence === noteSelectionSequence) {
            noteSelectionController = null;
            finishNoteSelection();
            setEditorLoading(false);
        }
    }
}

export function openLastModifiedNote() {
    if (!state.notes.length) return;
    const mostRecent = state.notes.slice().sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))[0];
    if (mostRecent) selectNote(mostRecent.hash_id);
}

// Serialize title changes with pins, editor saves and selection of the same note.
async function renameNote(source, buildTitle) {
    const id = source.hash_id;
    const editing = state.currentNote?.hash_id === id;
    const busy = () => noteSelectionController || getPendingMetadataUpdate(id);
    if (busy()) throw new Error('Wait for the note to finish loading or saving.');
    if (editing && (state.hasUnsavedChanges || state.saveQueue.runnerPromise)) {
        if (!await saveNote(false) || state.hasUnsavedChanges || state.currentNote?.hash_id !== id || busy()) {
            throw new Error('Finish saving this note before moving it.');
        }
    }

    const known = state.notes.find(item => item.hash_id === id);
    const note = editing ? state.currentNote : (known?.version > source.version ? known : source);
    const previous = note.title || '';
    const title = buildTitle(previous);
    if (title === previous) return null;
    const version = Number(editing ? state.originalVersion : note.version);
    const pending = persistTitle(note, title, version);
    // Other operations wait for completion. Only the move UI reports a failure.
    pendingMetadataUpdates.set(id, pending.catch(() => {}));
    updatePinButtons(state.currentNote);
    try {
        const updated = await pending;
        return { previous, updated };
    } finally {
        pendingMetadataUpdates.delete(id);
        updatePinButtons(state.currentNote);
    }
}

async function persistTitle(note, title, version) {
    const id = note.hash_id;
    let data;
    try {
        data = await moveNote(id, title, version);
    } catch (error) {
        if (error.status === 409 && state.currentNote?.hash_id === id) showStaleBanner();
        throw error;
    }
    if (data.hash_id !== id || data.title !== title || Number(data.version) !== version + 1) {
        throw new Error('Unexpected move response. Refresh to check the note.');
    }
    const fields = { title, version: version + 1, updated_at: data.updated_at };
    const previousSavedTitle = state.savedTitle;
    updateNoteSummary({ ...note, ...fields });
    if (applyNoteMetadata(id, fields, version)) {
        const input = document.getElementById('noteTitle');
        // Keep edits typed while the move request was in flight.
        if (input.value.trim() === previousSavedTitle) input.value = title;
        updateNoteStatus();
        renderInspector();
    }
    refreshNotesView();
    return { hash_id: id, ...fields };
}

export async function togglePinnedForCurrentNote() {
    const hashId = state.currentNote?.hash_id;
    const selection = noteSelectionSequence;
    if (!hashId || noteSelectionController || getPendingMetadataUpdate(hashId)) return;

    if (state.hasUnsavedChanges || state.saveQueue.runnerPromise) {
        if (!await saveNote(false) || state.hasUnsavedChanges) return;
        if (selection !== noteSelectionSequence || noteSelectionController || state.currentNote?.hash_id !== hashId
            || getPendingMetadataUpdate(hashId)) return;
    }

    const nextPinned = normalizePinnedFlag(state.currentNote) === 1 ? 0 : 1;
    const pending = updatePinnedNote(hashId, nextPinned);
    pendingMetadataUpdates.set(hashId, pending);
    updatePinButtons(state.currentNote);

    try {
        await pending;
    } finally {
        pendingMetadataUpdates.delete(hashId);
        if (state.currentNote?.hash_id === hashId) updatePinButtons(state.currentNote);
    }
}

export async function togglePinnedForNote(hashId) {
    if (state.currentNote?.hash_id === hashId) return togglePinnedForCurrentNote();
    try {
        const note = await getNoteForAction(hashId);
        if (!note || getPendingMetadataUpdate(hashId)) return;
        const pending = updatePinnedNote(hashId, normalizePinnedFlag(note) ? 0 : 1);
        const settled = pending.catch(() => {});
        pendingMetadataUpdates.set(hashId, settled);
        try {
            await pending;
        } finally {
            if (pendingMetadataUpdates.get(hashId) === settled) pendingMetadataUpdates.delete(hashId);
        }
    } catch (error) {
        alert('Error updating pin state: ' + error.message);
    }
}

async function updatePinnedNote(hashId, isPinned) {
    try {
        const updatedNote = await setPinned(hashId, isPinned);
        const version = Number(updatedNote?.version);
        if (updatedNote?.hash_id !== hashId || !Number.isInteger(version) || version < 1) {
            throw new Error('Invalid pin response');
        }

        const pinResult = applyPinState(updatedNote);
        if (pinResult !== 'unrelated') {
            if (pinResult === 'applied') {
                updateNoteStatus();
            } else {
                showStaleBanner();
            }
            renderInspector();
        }
        renderNotesList(currentSearchTerm());
    } catch (error) {
        console.error('Error toggling pin state:', error);
        alert('Error updating pin state. Please try again.');
    }
}

export async function createNewNote() {
    const requestSequence = ++noteSelectionSequence;
    if (noteSelectionController) noteSelectionController.abort();
    noteSelectionController = null;

    // Save current note if there are unsaved changes
    if (state.hasUnsavedChanges) {
        if (!await saveNote(false) || state.hasUnsavedChanges) return;
    }
    if (requestSequence !== noteSelectionSequence) return;

    setEditorLoading(false);
    cancelDraftTimers();
    resetDraftState();
    document.getElementById('noteTitle').value = '';
    setViewMode(false, { remember: false, focus: false });
    if (state.isHtmlMode) setHtmlMode(false);
    setEditorHtml(DEFAULT_NEW_NOTE_CONTENT);
    setCurrentTags([]);

    updatePinButtons(null);
    hideStaleBanner();
    clearTimeout(state.autoSaveTimer);
    syncCurrentNoteToUrl('');

    updateUnsavedIndicator();
    renderInspector();

    renderNotesList(document.getElementById('searchInput').value);
    const noteContent = document.getElementById('noteContent');
    if (noteContent) {
        noteContent.focus();
        const selection = window.getSelection();
        if (selection) {
            const range = document.createRange();
            range.selectNodeContents(noteContent);
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);
        }
    }
}

function clearDeletedNote(reset = true) {
    ++noteSelectionSequence;
    noteSelectionController?.abort();
    noteSelectionController = null;
    setEditorLoading(false);
    if (reset) {
        cancelDraftTimers();
        resetDraftState();
    }

    updatePinButtons(null);
    document.getElementById('noteTitle').value = '';
    setEditorHtml('');
    setCurrentTags([]);

    syncCurrentNoteToUrl('');
    updateUnsavedIndicator();
    renderInspector();
}

// A context-menu deletion must never select the target or reset another draft.
export async function deleteNoteById(hashId) {
    if (state.currentNote?.hash_id === hashId) return deleteNote();
    const note = state.searchResults?.find(item => item.hash_id === hashId)
        || state.notes.find(item => item.hash_id === hashId);
    if (!note) return;
    const identity = state.activeNoteEpoch;
    if (!await showDeleteConfirmDialog(false, note.title)) return;
    try {
        const metadata = getPendingMetadataUpdate(hashId);
        if (metadata) await metadata;
        // If the editor switched while confirming, leave its new state alone.
        if (identity !== state.activeNoteEpoch || state.currentNote?.hash_id === hashId) return;
        await deleteStoredNote(note);
    } catch (error) {
        reportDeleteError(error);
    }
}

function reportDeleteError(error) {
    console.error('Error deleting note:', error);
    alert(error instanceof ApiError ? 'Error deleting note: ' + error.message : 'Error deleting note. Please try again.');
}

export async function deleteNote() {
    const isUnsavedDraft = !state.currentNote;
    const hadPendingAutoSave = state.hasUnsavedChanges && state.autoSaveTimer != null;
    clearTimeout(state.autoSaveTimer);
    state.autoSaveTimer = null;

    const resumeAutoSave = () => {
        if (!hadPendingAutoSave || !state.hasUnsavedChanges || state.activeNoteEpoch !== confirmedIdentity) return;
        clearTimeout(state.autoSaveTimer);
        state.autoSaveTimer = setTimeout(() => {
            if (state.hasUnsavedChanges) {
                saveNote(false);
            }
        }, AUTO_SAVE_DELAY_MS);
    };

    const confirmedIdentity = state.activeNoteEpoch;
    const confirmed = await showDeleteConfirmDialog(isUnsavedDraft, state.currentNote?.title ?? null);
    if (!confirmed) {
        resumeAutoSave();
        return;
    }

    // A save that was already in flight may have created the draft while the
    // confirmation dialog was open. Re-read currentNote before deciding
    // whether this is a local discard or a server-side delete.
    if (confirmedIdentity !== state.activeNoteEpoch) return;
    if (state.unloadSavePromise) await state.unloadSavePromise;
    if (confirmedIdentity !== state.activeNoteEpoch) return;
    if (state.saveQueue.runnerPromise) await state.saveQueue.runnerPromise;
    if (confirmedIdentity !== state.activeNoteEpoch) return;
    const metadata = getPendingMetadataUpdate(state.currentNote?.hash_id);
    if (metadata) await metadata;
    if (confirmedIdentity !== state.activeNoteEpoch) return;
    // An uncertain POST may already have stored this stable draft ID. DELETE is
    // safe even when the create never reached the server.
    const noteToDelete = state.currentNote || (state.newNoteHashId
        ? { hash_id: state.newNoteHashId, tags: [...state.currentTags] }
        : null);
    if (!noteToDelete) {
        clearDeletedNote();
        renderNotesList(document.getElementById('searchInput').value);

        const firstVisibleNote = hasServerFilters()
            ? state.searchResults?.[0]
            : state.notes[0];
        if (firstVisibleNote) {
            await selectNote(firstVisibleNote.hash_id);
        }
        return;
    }

    try {
        await deleteStoredNote(noteToDelete);
    } catch (error) {
        reportDeleteError(error);
        resumeAutoSave();
    }
}

// Both entry points use the same API and list reconciliation. Register the write
// so a concurrent selection waits until the note has been removed from state.
async function deleteStoredNote(noteToDelete) {
    const pending = requestDeleteNote(noteToDelete.hash_id);
    const settled = pending.catch(() => {});
    pendingMetadataUpdates.set(noteToDelete.hash_id, settled);
    try {
        const result = await pending;
        resetPageRequest();
        if (state.currentNote?.hash_id === noteToDelete.hash_id
            || (!state.currentNote && state.newNoteHashId === noteToDelete.hash_id)) cancelDraftTimers();
        const wasActive = removeNote(noteToDelete.hash_id, result.public_default_hash_id ?? null);
        if (noteToDelete.tags?.length) void refreshAvailableTags();
        if (!wasActive) {
            if (hasServerFilters()) await refreshNotesView();
            else renderNotesList(currentSearchTerm());
            return;
        }
        clearDeletedNote(false);
        if (hasServerFilters()) {
            await refreshNotesView();
        } else {
            renderNotesList(currentSearchTerm());
        }

        // Select first note if available.
        const firstVisibleNote = hasServerFilters()
            ? state.searchResults?.[0]
            : state.notes[0];
        if (firstVisibleNote) {
            selectNote(firstVisibleNote.hash_id);
        }
    } finally {
        if (pendingMetadataUpdates.get(noteToDelete.hash_id) === settled) {
            pendingMetadataUpdates.delete(noteToDelete.hash_id);
        }
    }
}

export async function refreshCurrentNote() {
    const hashId = state.currentNote?.hash_id;
    if (!hashId || noteSelectionController) return;
    const selection = noteSelectionSequence;
    const revision = state.editRevision;
    const version = state.originalVersion;

    try {
        const note = await getNote(hashId);
        if (selection !== noteSelectionSequence || state.currentNote?.hash_id !== hashId
            || revision !== state.editRevision || version !== state.originalVersion) return;

        if (note?.hash_id === hashId) {
            displayLoadedNote(note);
            void refreshAvailableTags();
            renderNotesList(document.getElementById('searchInput').value);
        }
    } catch (error) {
        console.error('Error refreshing note:', error);
    }
}
