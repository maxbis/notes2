import state from './state.js';
import { getNoteHistory, restoreNoteVersion } from './api.js';
import { saveNote } from './save.js';
import { applyHistoryRestore, getPendingMetadataUpdate, refreshCurrentNote } from './notes.js';
import { isMobileLayout } from './utils.js';
import { buildHistoryPreviewDocument } from './history-preview.js';

const byId = id => document.getElementById(id);
const dateLabel = value => new Date(value.replace(' ', 'T')).toLocaleString();

export function initNoteHistory() {
    const dialog = byId('noteHistoryDialog');
    if (!dialog) return;
    const list = byId('noteHistoryList');
    const status = byId('noteHistoryStatus');
    const restore = byId('noteHistoryRestore');
    const close = byId('noteHistoryClose');
    const cancel = byId('noteHistoryCancel');
    const confirmation = byId('noteHistoryConfirmation');
    let hashId, expectedVersion, selectedId, controller, trigger;
    let loading = false;
    let restoring = false;
    let confirming = false;
    let needsReload = false;

    const resetConfirmation = () => {
        confirming = false;
        confirmation.hidden = true;
        cancel.hidden = true;
        restore.textContent = 'Restore this version';
    };
    const clearPreview = () => {
        selectedId = null;
        restore.disabled = true;
        byId('noteHistoryPreviewTitle').textContent = '';
        byId('noteHistoryTags').textContent = '';
        byId('noteHistoryPreview').srcdoc = buildHistoryPreviewDocument('');
        resetConfirmation();
    };
    const selectVersion = async version => {
        controller?.abort();
        controller = new AbortController();
        const request = controller;
        clearPreview();
        status.textContent = 'Loading version…';
        list.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.versionId === String(version.id))));
        try {
            const snapshot = await getNoteHistory(hashId, version.id, request.signal);
            if (!dialog.open || request !== controller) return;
            selectedId = Number(snapshot.id);
            byId('noteHistoryPreviewTitle').textContent = snapshot.title;
            byId('noteHistoryTags').textContent = snapshot.tags.length ? `Tags: ${snapshot.tags.join(', ')}` : 'No tags';
            byId('noteHistoryPreview').srcdoc = buildHistoryPreviewDocument(snapshot.content);
            status.textContent = `Note saved ${dateLabel(snapshot.note_updated_at)} · Checkpoint created ${dateLabel(snapshot.created_at)}`;
            restore.disabled = needsReload;
        } catch (error) {
            if (request === controller && error.name !== 'AbortError') status.textContent = error.message || 'Could not load this version.';
        }
    };

    const open = async event => {
        if (isMobileLayout() || loading || dialog.open || !state.currentNote || state.pendingNoteHashId) return;
        loading = true;
        trigger = event.currentTarget;
        const openingHashId = state.currentNote.hash_id;
        try {
            // Flush the current draft before making the background editor inert.
            const pending = getPendingMetadataUpdate(openingHashId);
            if (pending) await pending;
            if (!await saveNote(false) || state.hasUnsavedChanges || state.currentNote?.hash_id !== openingHashId || state.pendingNoteHashId) return;
            await refreshCurrentNote();
            if (state.hasUnsavedChanges || state.currentNote?.hash_id !== openingHashId || state.pendingNoteHashId || isMobileLayout()) return;
            hashId = openingHashId;
            expectedVersion = Number(state.originalVersion);
            needsReload = false;
            clearPreview();
            list.replaceChildren();
            status.textContent = 'Loading history…';
            dialog.showModal();
            close.focus();
            controller = new AbortController();
            const request = controller;
            const result = await getNoteHistory(hashId, null, request.signal);
            if (!dialog.open || controller !== request) return;
            status.textContent = result.versions.length ? 'Select a saved version to preview it.' : 'No saved versions yet. A checkpoint is kept before the first change to an existing note.';
            for (const version of result.versions) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'note-history-item';
                button.dataset.versionId = version.id;
                button.setAttribute('aria-pressed', 'false');
                const date = document.createElement('strong');
                date.textContent = dateLabel(version.note_updated_at);
                const title = document.createElement('span');
                title.textContent = version.title;
                button.append(date, title);
                button.addEventListener('click', () => { if (!restoring) void selectVersion(version); });
                list.append(button);
            }
            if (result.versions.length) await selectVersion(result.versions[0]);
        } catch (error) {
            if (error.name !== 'AbortError') {
                if (dialog.open) status.textContent = error.message || 'Could not load history.';
                else window.alert('Could not open history: ' + error.message);
            }
        } finally {
            loading = false;
        }
    };

    restore.addEventListener('click', async () => {
        if (!selectedId || restoring) return;
        if (!confirming) {
            confirming = true;
            confirmation.hidden = false;
            cancel.hidden = false;
            restore.textContent = 'Confirm restore';
            return;
        }
        restoring = true;
        restore.disabled = close.disabled = cancel.disabled = true;
        list.querySelectorAll('button').forEach(button => { button.disabled = true; });
        status.textContent = 'Restoring version…';
        try {
            const note = await restoreNoteVersion(hashId, selectedId, expectedVersion);
            applyHistoryRestore(note, hashId);
            dialog.close();
        } catch (error) {
            status.textContent = error.message || 'Could not restore this version.';
            resetConfirmation();
            // Reopen history after a conflict or pruned target to choose a current version.
            needsReload = error.status === 409 || error.status === 404;
            restore.disabled = needsReload;
        } finally {
            restoring = false;
            close.disabled = cancel.disabled = false;
            if (dialog.open) {
                list.querySelectorAll('button').forEach(button => { button.disabled = false; });
                if (!restore.disabled) restore.focus();
            }
        }
    });
    cancel.addEventListener('click', resetConfirmation);
    close.addEventListener('click', () => { if (!restoring) dialog.close(); });
    dialog.addEventListener('cancel', event => { if (restoring) event.preventDefault(); });
    dialog.addEventListener('close', () => {
        controller?.abort();
        clearPreview();
        trigger?.focus();
    });
    // Keep application shortcuts from acting on the inert editor behind the dialog.
    document.addEventListener('keydown', event => { if (dialog.open) event.stopPropagation(); }, true);
    document.querySelectorAll('[data-note-history]').forEach(button => button.addEventListener('click', open));
}
