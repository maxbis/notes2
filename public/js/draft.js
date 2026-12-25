import state from './state.js';
import { getEditorHtml } from './editor.js';
import { getCurrentTags, tagsEqual } from './tags.js';
import { hasMeaningfulNoteContent } from './utils.js';

export function readDraft() {
    return {
        title: document.getElementById('noteTitle').value.trim(),
        html: getEditorHtml(),
        tags: getCurrentTags()
    };
}

export function draftChanged({ title, html, tags }) {
    if (!state.currentNote) return hasMeaningfulNoteContent(title, html, tags);
    return title !== state.savedTitle || html !== state.savedContent || !tagsEqual(tags, state.savedTags);
}
