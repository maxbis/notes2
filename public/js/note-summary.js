import { stripHtmlTags } from './utils.js';

const PREVIEW_LENGTH = 160;

function previewFromContent(content) {
    const plainText = stripHtmlTags(content || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (plainText.length <= PREVIEW_LENGTH) return plainText;
    return `${plainText.slice(0, PREVIEW_LENGTH).trimEnd()}…`;
}

export function normalizePinnedFlag(note) {
    return Number(note?.is_pinned) === 1 ? 1 : 0;
}

export function sortNotesByPinnedAndUpdated(notes) {
    return [...notes].sort((left, right) => {
        const pinnedDiff = normalizePinnedFlag(right) - normalizePinnedFlag(left);
        if (pinnedDiff !== 0) return pinnedDiff;
        return new Date(right.updated_at) - new Date(left.updated_at);
    });
}

export function normalizeNote(note) {
    return {
        ...note,
        tags: Array.isArray(note?.tags) ? [...note.tags] : [],
        is_pinned: normalizePinnedFlag(note)
    };
}

export function noteToSummary(note) {
    const { tags, is_pinned } = normalizeNote(note);
    return {
        hash_id: note?.hash_id || '',
        public_token: note?.public_token || null,
        is_published: Number(note?.is_published) === 1 ? 1 : 0,
        title: note?.title || '',
        preview: typeof note?.preview === 'string'
            ? note.preview
            : previewFromContent(note?.content || ''),
        is_pinned,
        created_at: note?.created_at || null,
        updated_at: note?.updated_at || null,
        version: note?.version != null ? Number(note.version) : null,
        tags
    };
}
