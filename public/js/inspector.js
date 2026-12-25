import state from './state.js';
import { readDraft } from './draft.js';
import { getNoteSharingStatus, SHARING_STATUS } from './sharing-state.js';

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getTextMetrics(text) {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) {
        return { wordCount: 0, charCount: 0, readingMinutes: 0 };
    }

    const words = normalized.split(' ').filter(Boolean);
    return {
        wordCount: words.length,
        charCount: normalized.length,
        readingMinutes: Math.max(1, Math.ceil(words.length / 200))
    };
}

function parseHtmlMetrics(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html || '', 'text/html');
    const text = doc.body?.textContent || '';
    const headings = Array.from(doc.body?.querySelectorAll('h1, h2, h3') || []).map((heading, index) => ({
        level: heading.tagName.toUpperCase(),
        text: (heading.textContent || '').replace(/\s+/g, ' ').trim() || `Section ${index + 1}`,
        index
    }));

    return {
        ...getTextMetrics(text),
        headings
    };
}

function formatDateTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString([], {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit'
    });
}

function renderTags(tags) {
    const tagsEl = document.getElementById('noteInspectorTags');
    if (!tagsEl) return;

    if (!tags.length) {
        tagsEl.innerHTML = '<span class="inspector-chip empty">No tags yet</span>';
        return;
    }

    tagsEl.innerHTML = tags
        .map((tag) => `<span class="inspector-chip">${escapeHtml(tag)}</span>`)
        .join('');
}

function renderOutline(headings) {
    const outlineEl = document.getElementById('noteInspectorOutline');
    if (!outlineEl) return;

    if (!headings.length) {
        outlineEl.innerHTML = '<div class="inspector-outline-empty">No headings in this note yet.</div>';
        return;
    }

    outlineEl.innerHTML = headings
        .map(({ index, level, text }) => `
            <button type="button" class="inspector-outline-item" data-heading-index="${index}">
                <span class="inspector-outline-level">${level}</span>
                <span class="inspector-outline-text">${escapeHtml(text)}</span>
            </button>
        `)
        .join('');

    outlineEl.querySelectorAll('.inspector-outline-item').forEach((button) => {
        button.addEventListener('click', () => {
            const headings = document.getElementById('noteContent')?.querySelectorAll('h1, h2, h3');
            const target = headings?.[Number(button.dataset.headingIndex)];
            if (!(target instanceof HTMLElement)) return;
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    });
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

function renderSharingStatus() {
    const sharingStatus = getNoteSharingStatus(state.currentNote, state.publicDefaultHashId);
    const isPublished = sharingStatus !== SHARING_STATUS.PRIVATE;
    const isDefaultPublished = sharingStatus === SHARING_STATUS.DEFAULT_PUBLISHED;
    const shareBadge = document.getElementById('inspectorShareBadge');
    if (shareBadge) {
        shareBadge.textContent = sharingStatus.label;
        shareBadge.classList.toggle('published', isPublished);
        shareBadge.classList.toggle('default-published', isDefaultPublished);
    }
    ['shareLinkBtn', 'shareLinkBtnMobile', 'shareLinkBtnInspector'].forEach((id) => {
        const button = document.getElementById(id);
        if (!button) return;
        button.classList.toggle('sharing-published', isPublished);
        button.classList.toggle('sharing-default-published', isDefaultPublished);
        button.setAttribute('aria-label', `${sharingStatus.label} — manage public access`);
        button.setAttribute('title', `${sharingStatus.label} — manage public access`);
        const label = button.querySelector('.inspector-action-label');
        if (label) label.textContent = sharingStatus.label;
    });
}

export function renderSaveStatus() {
    const hasNote = Boolean(state.currentNote);
    const statusText = state.isIndicatorSaveInProgress
        ? 'Saving…'
        : state.hasUnsavedChanges
            ? 'Unsaved changes'
            : hasNote
                ? 'Saved'
                : 'Draft';

    const stateEl = document.getElementById('inspectorNoteState');
    if (stateEl) {
        stateEl.textContent = statusText;
        stateEl.classList.toggle('unsaved', state.hasUnsavedChanges && !state.isIndicatorSaveInProgress);
        stateEl.classList.toggle('saving', state.isIndicatorSaveInProgress);
    }
}

// Keep this breakpoint in sync with .inspector-panel in style.css.
const inspectorLayout = window.matchMedia('(min-width: 1280px)');
export function watchInspectorVisibility() {
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && inspectorLayout.matches) renderInspector();
    });
    inspectorLayout.addEventListener('change', () => {
        if (inspectorLayout.matches) renderInspector();
    });
}

let lastHtml;
let metrics;
export function renderInspector(snapshot) {
    renderSharingStatus();
    if (!inspectorLayout.matches || document.hidden) return;
    const emptyEl = document.getElementById('noteInspectorEmpty');
    const contentEl = document.getElementById('noteInspectorContent');
    if (!emptyEl || !contentEl) return;

    const draft = snapshot ?? readDraft();
    if (draft.html !== lastHtml) {
        metrics = parseHtmlMetrics(draft.html);
        lastHtml = draft.html;
    }
    const hasNote = Boolean(state.currentNote);
    const htmlTrimmed = draft.html.replace(/\s+/g, ' ').trim();
    const isBlankDraft = !hasNote && htmlTrimmed === '<p>empty note</p>' && !draft.title && !draft.tags.length;
    const hasDraftContent = !isBlankDraft && Boolean(draft.title || metrics.wordCount || draft.tags.length);

    if (!hasNote && !hasDraftContent) {
        emptyEl.hidden = false;
        contentEl.hidden = true;
        return;
    }

    emptyEl.hidden = true;
    contentEl.hidden = false;

    const updatedAt = state.currentNote?.updated_at || '';
    const createdAt = state.currentNote?.created_at || '';
    const version = state.currentNote?.version != null ? String(state.currentNote.version) : 'Draft';
    const isPinned = Number(state.currentNote?.is_pinned) === 1;
    setText('inspectorWordCount', String(metrics.wordCount));
    setText('inspectorReadingTime', `${metrics.readingMinutes} min`);
    setText('inspectorCharCount', String(metrics.charCount));
    setText('inspectorHeadingCount', String(metrics.headings.length));
    setText('inspectorCreatedAt', formatDateTime(createdAt));
    setText('inspectorUpdatedAt', formatDateTime(updatedAt));
    setText('inspectorVersion', version);

    renderSaveStatus();

    const pinBadge = document.getElementById('inspectorPinBadge');
    if (pinBadge) pinBadge.hidden = !isPinned;

    renderTags(draft.tags);
    renderOutline(metrics.headings);
}
