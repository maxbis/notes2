// Note actions share the same handlers in the inspector and sidebar context menu.
import state, { applySharingState, applyPublicDefault } from './state.js';
import { getEditorHtml } from './editor.js';
import { getCurrentTags } from './tags.js';
import { getEditorLink, getPublicLink, hasMeaningfulNoteContent } from './utils.js';
import { saveNote } from './save.js';
import { showModal, showShareDialog } from './modals.js';
import { setDefaultPublished, updateNoteSharing } from './api.js';
import { getNoteForAction, renderNotesList } from './notes.js';
import { renderInspector } from './inspector.js';
import { exportNoteToPdf } from './pdf-export.js';
import { exportNoteToMarkdown } from './markdown-export.js';

async function saveNoteForLink(dialogTitle, emptyDraftMessage) {
    const hashId = state.currentNote?.hash_id ?? null;
    if (state.pendingNoteHashId || hashId !== state.selectedNoteHashId) return null;

    if (!hashId) {
        const title = (document.getElementById('noteTitle')?.value || '').trim();
        const content = (getEditorHtml() || '').trim();
        const tags = getCurrentTags();

        if (!hasMeaningfulNoteContent(title, content, tags)) {
            await showModal(dialogTitle, emptyDraftMessage, 'OK', 'Close');
            return null;
        }
    }

    if (!hashId || state.hasUnsavedChanges || state.saveQueue.runnerPromise) {
        if (!await saveNote(false) || state.hasUnsavedChanges) return null;
    }

    const note = state.currentNote;
    if (!note?.hash_id || (hashId && note.hash_id !== hashId)
        || state.pendingNoteHashId || state.selectedNoteHashId !== note.hash_id) return null;
    return note;
}

export async function manageNoteSharing(hashId = null) {
    const note = hashId && state.currentNote?.hash_id !== hashId
        ? await getNoteForAction(hashId)
        : await saveNoteForLink('Sharing', 'Write something first, then publish the note.');
    if (!note || (hashId && note.hash_id !== hashId)) return;
    const targetId = note.hash_id;

    const renderSharingSurfaces = () => {
        renderInspector();
        renderNotesList(document.getElementById('searchInput')?.value || '');
    };

    const getDefaultPublishedNote = () => {
        const hashId = state.publicDefaultHashId;
        if (!hashId) return null;
        return state.notes.find(note => note.hash_id === hashId)
            || state.searchResults?.find(note => note.hash_id === hashId)
            || null;
    };

    const applySharingAction = async (action) => {
        const updatedNote = await updateNoteSharing(targetId, action);
        applySharingState(targetId, updatedNote, action);
        renderSharingSurfaces();
        return updatedNote;
    };

    const changeDefault = async (id) => {
        const result = await setDefaultPublished(id);
        applyPublicDefault(result.public_default_hash_id ?? null);
        renderSharingSurfaces();
    };

    await showShareDialog({
        note,
        getUrl: (note) => getPublicLink(note?.public_token),
        onPublish: () => applySharingAction('publish'),
        onDisable: () => applySharingAction('disable'),
        onRegenerate: () => applySharingAction('regenerate'),
        getPublicDefaultHashId: () => state.publicDefaultHashId,
        getDefaultPublishedNote,
        onSetDefaultPublished: () => changeDefault(targetId),
        onRemoveDefaultPublished: () => changeDefault(null)
    });
}

export async function copyNoteEditorLink(hashId = null) {
    const note = hashId && state.currentNote?.hash_id !== hashId
        ? await getNoteForAction(hashId)
        : await saveNoteForLink('Link', 'Write something first, then create an editable link.');
    if (!note || (hashId && note.hash_id !== hashId)) return;

    const url = getEditorLink(note.hash_id);
    if (!url) {
        await showModal('Link', 'No editable link could be generated for this note.', 'OK', 'Close');
        return;
    }

    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(url);
            await showModal('Link', 'Editable link copied.', 'OK', 'Close');
            return;
        }
    } catch (e) {
        console.warn('Clipboard write failed:', e);
    }

    window.prompt('Copy this editable link:', url);
}

export async function exportNotePdf(hashId = null) {
    // Export the open editor's current contents, including unsaved edits.
    if (!hashId || state.currentNote?.hash_id === hashId) return exportNoteToPdf();
    const note = await getNoteForAction(hashId);
    if (note) return exportNoteToPdf(note);
}

export async function exportNoteMarkdown(hashId = null) {
    // Export the open editor's current contents, including unsaved edits.
    if (!hashId || state.currentNote?.hash_id === hashId) return exportNoteToMarkdown();
    const note = await getNoteForAction(hashId);
    if (note) return exportNoteToMarkdown(note);
}
