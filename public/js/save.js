// Save logic with conflict handling and auto-save
import state, { API_ENDPOINT, AUTO_SAVE_DELAY_MS } from './state.js';
import { readJsonResponse } from './api.js';
import { readDraft, draftChanged } from './draft.js';
import { updateUnsavedIndicator, updateLastSavedTime } from './indicators.js';
import { updateTagsAfterSave, setCurrentTags, setSavedTags } from './tags.js';
import { renderInspector, renderSaveStatus } from './inspector.js';
import { upsertNoteSummary } from './note-summary.js';
import { getPendingMetadataUpdate, updatePinButtons } from './notes.js';

const CHANGE_CHECK_DELAY_MS = 400;

function checkDraft(draft) {
    clearTimeout(state.changeCheckTimer);
    state.changeCheckTimer = null;
    state.hasUnsavedChanges = draftChanged(draft);
    if (!state.hasUnsavedChanges) {
        clearTimeout(state.autoSaveTimer);
        const lastSaved = document.getElementById('lastSaved');
        if (state.currentNote?.updated_at) updateLastSavedTime(new Date(state.currentNote.updated_at));
        else if (lastSaved) lastSaved.textContent = '';
    }
    updateUnsavedIndicator();
    renderInspector(draft);
}

export function trackChanges() {
    state.editRevision++;
    if (!state.hasUnsavedChanges) {
        state.hasUnsavedChanges = true;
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
    state.newNoteHashId = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
    return state.newNoteHashId;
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
    state.saveQueue.pending = true;
    state.saveQueue.pendingShowFeedback = state.saveQueue.pendingShowFeedback || !!showFeedback;
    state.saveQueue.pendingForceOverwrite = state.saveQueue.pendingForceOverwrite || !!forceOverwrite;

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
                    // Capture the parameters for this save
                    const nextShowFeedback = state.saveQueue.pendingShowFeedback;
                    const nextForceOverwrite = state.saveQueue.pendingForceOverwrite;

                    // Clear the pending flags
                    state.saveQueue.pending = false;
                    state.saveQueue.pendingShowFeedback = false;
                    state.saveQueue.pendingForceOverwrite = false;

                    // Perform the actual save
                    const result = await performSave(nextShowFeedback, nextForceOverwrite);
                    // A no-op after a cancelled conflict must keep the failed save result.
                    if (result !== null) lastResult = result;
                }

                // All saves complete - resolve all waiting promises
                const waiters = state.saveQueue.idleWaiters;
                state.saveQueue.idleWaiters = [];
                waiters.forEach(w => w.resolve(lastResult));
            } catch (err) {
                // On error, reject all waiting promises
                const waiters = state.saveQueue.idleWaiters;
                state.saveQueue.idleWaiters = [];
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
        let response;
        let attemptForceOverwrite = !!forceOverwrite;
        if (existingHashId) {

            while (true) {
                // Update existing note
                const updateData = {
                    hash_id: hashId,
                    title: title,
                    content: content,
                    tags: tags,
                    expected_version: state.originalVersion,
                    force_overwrite: !!attemptForceOverwrite
                };
                console.log(`[SAVE UPDATE] Sending PUT request`, {
                    hash_id: hashId,
                    titleLength: title.length,
                    contentLength: content.length
                });
                response = await fetch(API_ENDPOINT, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(updateData)
                });

                // Server-enforced optimistic lock: 409 means someone saved since our last known version.
                // With queued saves, this should not happen due to our own overlapping requests anymore.
                if (response.status === 409 && !attemptForceOverwrite) {
                    const conflict = await readJsonResponse(response, 'saveNote:conflict409');
                    const serverUpdatedAt = conflict?.updated_at ? new Date(conflict.updated_at) : new Date();
                    console.warn(`[SAVE CONFLICT DETECTED]`, {
                        expectedVersion: state.originalVersion,
                        serverVersion: conflict?.server_version,
                        behindBy: conflict?.behind_by
                    });

                    const conflictResolved = await showConflictDialog(
                        serverUpdatedAt,
                        conflict?.title,
                        conflict?.content,
                        conflict?.behind_by
                    );

                    if (!conflictResolved) {
                        console.log(`[SAVE CANCELLED] User chose to cancel and refresh due to conflict`);
                        await refreshCurrentNote();
                        return false;
                    }

                    console.log(`[SAVE OVERWRITE] User chose to overwrite conflicting version`);
                    attemptForceOverwrite = true;
                    continue;
                }

                break;
            }
        } else {
            // Create new note
            const createData = {
                hash_id: hashId,
                title: title,
                content: content,
                tags: tags,
                is_pinned: 0
            };
            console.log(`[SAVE CREATE] Sending POST request`, {
                titleLength: title.length,
                contentLength: content.length
            });
            response = await fetch(API_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(createData)
            });
        }

        const savedNote = await readJsonResponse(response, `saveNote:${saveType}`);

        if (!response.ok || savedNote?.error || savedNote?.hash_id !== hashId) {
            const error = savedNote?.error || (response.ok ? 'Invalid save response' : `HTTP ${response.status}`);
            console.error(`[SAVE ERROR] Failed to save note:`, error, {
                noteId: state.currentNote?.hash_id,
                responseStatus: response.status
            });
            alert('Error saving note: ' + error);
            return false;
        }
        const replayedDraft = !existingHashId && savedNote.draft_replayed === true;

        console.log(`[SAVE SUCCESS] Note saved successfully`, {
            noteId: savedNote.hash_id,
            savedTimestamp: savedNote.updated_at,
            title: savedNote.title?.substring(0, 50),
            saveType: saveType
        });

        // Keep complete content only in currentNote; sidebar collections store summaries.
        if (state.currentNote) {
            upsertNoteSummary(state.notes, savedNote);
            if (Array.isArray(state.searchResults)) {
                upsertNoteSummary(state.searchResults, savedNote, false);
            }
            state.currentNote = savedNote;
        } else {
            upsertNoteSummary(state.notes, savedNote);
            if (Array.isArray(state.searchResults)) {
                upsertNoteSummary(state.searchResults, savedNote, false);
            }
            state.currentNote = savedNote;
            state.selectedNoteHashId = savedNote.hash_id;
            state.originalVersion = savedNote.version != null ? Number(savedNote.version) : null; // Set version for new notes
        }
        state.newNoteHashId = null;

        // Re-sort with pinned notes first.
        state.notes.sort((a, b) => {
            const pinnedDiff = (Number(b?.is_pinned) === 1 ? 1 : 0) - (Number(a?.is_pinned) === 1 ? 1 : 0);
            if (pinnedDiff !== 0) return pinnedDiff;
            return new Date(b.updated_at) - new Date(a.updated_at);
        });
        if (Array.isArray(state.searchResults)) {
            state.searchResults.sort((a, b) => {
                const pinnedDiff = (Number(b?.is_pinned) === 1 ? 1 : 0) - (Number(a?.is_pinned) === 1 ? 1 : 0);
                if (pinnedDiff !== 0) return pinnedDiff;
                return new Date(b.updated_at) - new Date(a.updated_at);
            });
        }
        updatePinButtons(state.currentNote);
        updateTagsAfterSave(savedNote, attemptForceOverwrite);

        // Update saved state
        state.savedTitle = savedNote.title || '';
        state.savedContent = savedNote.content || '';
        setSavedTags(savedNote.tags || []);
        const editedDuringSave = revision !== state.editRevision;
        if (!editedDuringSave && !replayedDraft) {
            setCurrentTags(savedNote.tags || []);
            state.hasUnsavedChanges = false;
            clearTimeout(state.autoSaveTimer);
        }

        // Update original version after successful save
        state.originalVersion = savedNote.version != null ? Number(savedNote.version) : null;

        // Update last saved timestamp
        const savedAt = new Date(savedNote.updated_at);
        updateLastSavedTime(savedAt);
        if (editedDuringSave || replayedDraft) {
            const latestDraft = readDraft();
            if (replayedDraft) latestDraft.title ||= 'Untitled';
            checkDraft(latestDraft);
            if (replayedDraft && state.hasUnsavedChanges) {
                // This draft originally created version 1. Later server edits still require conflict resolution.
                state.originalVersion = 1;
                state.saveQueue.pending = true;
                state.saveQueue.pendingShowFeedback ||= showFeedback;
                state.saveQueue.pendingForceOverwrite = false;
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
        alert('Error saving note. Please try again.');
        return false;
    }
}

export async function saveBeforeUnload(event) {
    if (!state.hasUnsavedChanges) return;

    const note = state.currentNote;
    const pending = state.unloadSaveInProgress || state.saveQueue.runnerPromise || getPendingMetadataUpdate(note?.hash_id);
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

    state.unloadSaveInProgress = true;
    try {
        const response = await fetch(API_ENDPOINT, {
            method: note ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            keepalive: true
        });
        const data = await readJsonResponse(response, 'saveBeforeUnload');
        if (!response.ok || data?.error || data?.hash_id !== hashId) {
            console.error('[SAVE UNLOAD ERROR] Could not save note', data?.error || response.status);
            return;
        }
        // The normal queue can reconcile a replay with the local draft and handle resulting conflicts.
        if (data.draft_replayed === true) return;
        if (state.currentNote !== note || state.selectedNoteHashId !== selection || state.originalVersion !== version
            || state.saveQueue.runnerPromise || (!note && state.newNoteHashId !== hashId)) return;

        state.currentNote = data;
        state.selectedNoteHashId = hashId;
        state.newNoteHashId = null;
        state.originalVersion = data.version != null ? Number(data.version) : null;
        state.savedTitle = data.title || '';
        state.savedContent = data.content || '';
        setSavedTags(data.tags || []);
        updateTagsAfterSave(data);
        upsertNoteSummary(state.notes, data);
        if (Array.isArray(state.searchResults)) {
            upsertNoteSummary(state.searchResults, data, false);
        }
        updatePinButtons(data);
        updateLastSavedTime(new Date(data.updated_at));
        if (revision !== state.editRevision) {
            checkDraft(readDraft());
        } else {
            setCurrentTags(data.tags || []);
            state.hasUnsavedChanges = false;
            clearTimeout(state.autoSaveTimer);
            updateUnsavedIndicator();
            renderInspector(draft);
        }
    } catch (error) {
        console.error('[SAVE UNLOAD EXCEPTION] Error during unload save', error);
    } finally {
        state.unloadSaveInProgress = false;
    }
}
