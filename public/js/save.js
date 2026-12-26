// Save logic with conflict handling and auto-save
import state, { AUTO_SAVE_DELAY_MS, markDraftChanged, retainDraftIdentity, captureDraftIdentity,
    isCurrentDraft, applySavedNote, queueSave, takeQueuedSave, takeSaveWaiters, reconcileReplayedDraft } from './state.js';
import { ApiError, createNote, updateNote } from './api.js';
import { readDraft, draftChanged } from './draft.js';
import { updateUnsavedIndicator, updateLastSavedTime } from './indicators.js';
import { updateTagsAfterSave, renderTagEditor } from './tags.js';
import { renderInspector, renderSaveStatus } from './inspector.js';
import { getPendingMetadataUpdate, updatePinButtons } from './notes.js';

const CHANGE_CHECK_DELAY_MS = 400;

function checkDraft(draft) {
    clearTimeout(state.changeCheckTimer);
    state.changeCheckTimer = null;
    state.hasUnsavedChanges = draftChanged(draft);
    if (!state.hasUnsavedChanges) {
        clearTimeout(state.autoSaveTimer);
        state.autoSaveTimer = null;
        const lastSaved = document.getElementById('lastSaved');
        if (state.currentNote?.updated_at) updateLastSavedTime(new Date(state.currentNote.updated_at));
        else if (lastSaved) lastSaved.textContent = '';
    }
    updateUnsavedIndicator();
    renderInspector(draft);
}

export function trackChanges() {
    const wasDirty = state.hasUnsavedChanges;
    markDraftChanged();
    if (!wasDirty) {
        updateUnsavedIndicator();
        renderSaveStatus();
    }

    clearTimeout(state.changeCheckTimer);
    state.changeCheckTimer = setTimeout(() => {
        // An undo can match the old baseline while a different version is being saved.
        if (state.saveQueue.runnerPromise) {
            renderInspector();
            return;
        }
        checkDraft(readDraft());
    }, CHANGE_CHECK_DELAY_MS);

    clearTimeout(state.autoSaveTimer);
    state.autoSaveTimer = setTimeout(() => {
        if (state.hasUnsavedChanges) saveNote(false);
    }, AUTO_SAVE_DELAY_MS);
}

// Dependencies that will be injected
let showConflictDialog = null;
let refreshCurrentNote = null;
let renderNotesList = null;
let refreshNotesView = null;

function getNewNoteHashId() {
    if (state.newNoteHashId) return state.newNoteHashId;

    const alphabet = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const bytes = new Uint8Array(22);
    crypto.getRandomValues(bytes);
    return retainDraftIdentity(Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join(''));
}

export function initSave(deps) {
    showConflictDialog = deps.showConflictDialog;
    refreshCurrentNote = deps.refreshCurrentNote;
    renderNotesList = deps.renderNotesList;
    refreshNotesView = deps.refreshNotesView;
}

/**
 * Queues a save operation to prevent overlapping saves that could cause self-conflicts.
 * 
 * The save queue ensures only one save runs at a time. If a save is already in progress,
 * this request is queued and will run immediately after the current save completes.
 * Multiple queued saves are coalesced (only the latest parameters are used).
 * 
 * @param {boolean} showFeedback - Whether to show user feedback after save
 * @param {boolean} forceOverwrite - Whether to force overwrite on version conflicts
 * @returns {Promise} Resolves when the save queue becomes idle
 */
export async function saveNote(showFeedback = true, forceOverwrite = false) {
    // Mark that a save is pending and merge parameters
    queueSave(showFeedback, forceOverwrite);

    return new Promise((resolve, reject) => {
        // Add this caller to the list of waiters
        state.saveQueue.idleWaiters.push({ resolve, reject });

        // If a queue processor is already running, just queue this request
        if (state.saveQueue.runnerPromise) return;

        // Start the queue processor
        state.saveQueue.runnerPromise = (async () => {
            try {
                let lastResult = true;
                // Process all queued saves sequentially
                while (state.saveQueue.pending) {
                    const next = takeQueuedSave();

                    // Perform the actual save
                    const result = await performSave(next.showFeedback, next.forceOverwrite);
                    // A no-op after a cancelled conflict must keep the failed save result.
                    if (result !== null) lastResult = result;
                }

                // All saves complete - resolve all waiting promises
                const waiters = takeSaveWaiters();
                waiters.forEach(w => w.resolve(lastResult));
            } catch (err) {
                // On error, reject all waiting promises
                const waiters = takeSaveWaiters();
                waiters.forEach(w => w.reject(err));
            } finally {
                // Clear the runner promise so a new one can start if needed
                state.saveQueue.runnerPromise = null;
            }
        })();
    });
}

async function performSave(showFeedback = true, forceOverwrite = false) {
    const existingHashId = state.currentNote?.hash_id;
    const pendingMetadata = getPendingMetadataUpdate(existingHashId);
    if (pendingMetadata) {
        // Pinning or moving advances the same version used by content saves.
        await pendingMetadata;
        if (state.currentNote?.hash_id !== existingHashId) return false;
    }

    const draft = readDraft();
    const { title: rawTitle, html: content, tags } = draft;
    const title = rawTitle || 'Untitled';
    const revision = state.editRevision;
    if (!forceOverwrite && !draftChanged(draft)) {
        checkDraft(draft);
        return null;
    }
    clearTimeout(state.changeCheckTimer);
    state.changeCheckTimer = null;
    const previousTitle = state.currentNote?.title || state.savedTitle || '';

    const timestamp = new Date().toISOString();
    const saveType = existingHashId ? 'UPDATE' : 'CREATE';
    console.log(`[SAVE ${saveType}] ${timestamp} - Starting save operation`, {
        noteId: state.currentNote?.hash_id || 'NEW',
        title: title.substring(0, 50),
        contentLength: content.length,
        showFeedback,
        forceOverwrite,
        originalVersion: state.originalVersion
    });

    try {
        const hashId = existingHashId || getNewNoteHashId();
        const identity = captureDraftIdentity();
        const body = { hash_id: hashId, title, content, tags };
        let savedNote;
        let attemptForceOverwrite = !!forceOverwrite;
        if (existingHashId) {
            const update = { ...body, expected_version: state.originalVersion, force_overwrite: attemptForceOverwrite };
            try {
                savedNote = await updateNote(update);
            } catch (error) {
                // Only a parsed conflict on the first attempt can offer an overwrite.
                if (attemptForceOverwrite || error.status !== 409 || !error.data) throw error;
                if (!isCurrentDraft(identity)) return false;
                const conflict = error.data;
                const overwrite = await showConflictDialog(
                    conflict.updated_at ? new Date(conflict.updated_at) : new Date(),
                    conflict.title,
                    conflict.content,
                    conflict.behind_by
                );
                if (!isCurrentDraft(identity)) return false;
                if (!overwrite) {
                    await refreshCurrentNote();
                    return false;
                }
                attemptForceOverwrite = true;
                savedNote = await updateNote({ ...update, force_overwrite: true });
            }
        } else {
            savedNote = await createNote({ ...body, is_pinned: 0 });
        }

        if (savedNote?.hash_id !== hashId) {
            alert('Error saving note: Invalid save response');
            return false;
        }
        const replayedDraft = !existingHashId && savedNote.draft_replayed === true;

        console.log(`[SAVE SUCCESS] Note saved successfully`, {
            noteId: savedNote.hash_id,
            savedTimestamp: savedNote.updated_at,
            title: savedNote.title?.substring(0, 50),
            saveType: saveType
        });

        // Compare tag changes with the previous baseline, then render only accepted responses.
        const editedDuringSave = revision !== state.editRevision;
        const previousTags = state.savedTags;
        if (!applySavedNote(savedNote, identity, revision)) return false;
        updateTagsAfterSave(savedNote, attemptForceOverwrite, previousTags);
        updatePinButtons(state.currentNote);
        if (!editedDuringSave && !replayedDraft) {
            renderTagEditor();
            clearTimeout(state.autoSaveTimer);
            state.autoSaveTimer = null;
        }

        // Update last saved timestamp
        const savedAt = new Date(savedNote.updated_at);
        updateLastSavedTime(savedAt);
        if (editedDuringSave || replayedDraft) {
            const latestDraft = readDraft();
            if (replayedDraft) latestDraft.title ||= 'Untitled';
            checkDraft(latestDraft);
            if (replayedDraft && state.hasUnsavedChanges) {
                // This draft originally created version 1. Later server edits still require conflict resolution.
                reconcileReplayedDraft(showFeedback);
            }
        } else {
            updateUnsavedIndicator();
            renderInspector(draft);
        }

        console.log(`[SAVE COMPLETE] Save operation finished`, {
            noteId: savedNote.hash_id,
            timestamp: savedAt.toISOString(),
            hasUnsavedChanges: state.hasUnsavedChanges
        });

        if (refreshNotesView) {
            refreshNotesView();
        } else if (saveType === 'CREATE' || previousTitle !== savedNote.title || showFeedback) {
            renderNotesList(document.getElementById('searchInput').value);
        }

        return true;
    } catch (error) {
        console.error(`[SAVE EXCEPTION] Error occurred during save:`, error, {
            noteId: state.currentNote?.hash_id,
            saveType: saveType,
            timestamp: new Date().toISOString()
        });
        alert(error instanceof ApiError ? 'Error saving note: ' + error.message : 'Error saving note. Please try again.');
        return false;
    }
}

export async function saveBeforeUnload(event) {
    if (!state.hasUnsavedChanges) return;

    const note = state.currentNote;
    const pending = state.unloadSavePromise || state.saveQueue.runnerPromise || getPendingMetadataUpdate(note?.hash_id);
    const draft = readDraft();
    if (!pending && !draftChanged(draft)) return;
    if (pending || (!note && state.newNoteHashId)) {
        // A pending write can advance the version. An earlier create may need a follow-up update.
        if (event) {
            event.preventDefault();
            event.returnValue = true;
        }
        if (!pending) return saveNote(false);
        return;
    }

    const revision = state.editRevision;
    const version = state.originalVersion;
    const selection = state.selectedNoteHashId;
    const hashId = note?.hash_id || getNewNoteHashId();
    const body = {
        hash_id: hashId,
        title: draft.title || 'Untitled',
        content: draft.html,
        tags: draft.tags,
        ...(note ? { expected_version: version, force_overwrite: false } : { is_pinned: 0 })
    };

    const identity = captureDraftIdentity();
    state.unloadSavePromise = (async () => {
        try {
            const write = note ? updateNote : createNote;
            const data = await write(body, { keepalive: true });
            if (data?.hash_id !== hashId) throw new Error('Invalid save response');
            // The normal queue can reconcile a replay with the local draft and handle resulting conflicts.
            if (data.draft_replayed === true) return;
            if (!isCurrentDraft(identity) || state.selectedNoteHashId !== selection || state.originalVersion !== version
                || state.saveQueue.runnerPromise || (!note && state.newNoteHashId !== hashId)) return;

            const previousTags = state.savedTags;
            if (!applySavedNote(data, identity, revision)) return;
            updateTagsAfterSave(data, false, previousTags);
            updatePinButtons(data);
            updateLastSavedTime(new Date(data.updated_at));
            if (revision !== state.editRevision) {
                checkDraft(readDraft());
            } else {
                renderTagEditor();
                clearTimeout(state.autoSaveTimer);
                state.autoSaveTimer = null;
                updateUnsavedIndicator();
                renderInspector(draft);
            }
        } catch (error) {
            console.error('[SAVE UNLOAD EXCEPTION] Error during unload save', error);
        } finally {
            state.unloadSavePromise = null;
        }
    })();
    return state.unloadSavePromise;
}
