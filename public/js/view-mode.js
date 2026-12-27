import state from './state.js';
import { isMobileLayout } from './utils.js';
import { getEditorHtml } from './editor.js';
import { renderNoteCode } from './public-code.js';
import { applySearchHighlights, clearSearchHighlights } from './search-highlights.js';
import { normalizeColumnWidth } from './table-width-values.js';

const preference = 'notes2.noteMode';
const previewTags = new Set('h1 h2 h3 h4 h5 h6 p br b i strong em u s small span mark li ol ul blockquote hr pre code details summary table caption colgroup col thead tbody tfoot th tr td div a'.split(' '));

function renderPreview(preview) {
    // Source mode can contain unsaved markup. Only attach passive note elements.
    const template = document.createElement('template');
    if (state.isHtmlMode) {
        template.innerHTML = getEditorHtml();
    } else {
        // Clone into the inert template without reparsing leading newlines in pre.
        for (const child of document.getElementById('noteContent').childNodes) {
            template.content.append(template.content.ownerDocument.importNode(child, true));
        }
    }
    for (const el of template.content.querySelectorAll('*')) {
        if (!previewTags.has(el.localName) || !(el instanceof HTMLElement)) {
            el.remove();
            continue;
        }
        for (const attr of Array.from(el.attributes)) {
            if (el.localName === 'col' && attr.name === 'width') {
                const width = normalizeColumnWidth(attr.value);
                if (width) el.setAttribute('width', width);
                else el.removeAttribute('width');
                continue;
            }
            if (el.localName === 'details' && attr.name === 'open') continue;
            if (['class', 'colspan', 'rowspan', 'data-todo-id', 'data-todo-completed-at', 'data-todo-completed-label'].includes(attr.name)) continue;
            if (el.localName === 'a' && attr.name === 'href' && /^(https?:|mailto:|tel:|#|\/)/i.test(attr.value.trim())) continue;
            el.removeAttribute(attr.name);
        }
        if (el.localName === 'a') {
            el.target = '_blank';
            el.rel = 'noopener noreferrer';
        }
    }
    preview.replaceChildren(template.content);
    renderNoteCode(preview);
}

// Keep the first visible block at the same offset across changes in wrapping.
// HTML source and plain-text notes have no matching blocks, so use scroll progress.
function scrollPosition(root) {
    const top = root.getBoundingClientRect().top;
    const index = Array.from(root.children).findIndex(child => child.getBoundingClientRect().bottom > top);
    const offset = index < 0 ? 0 : root.children[index].getBoundingClientRect().top - top;
    const progress = root.scrollTop / Math.max(1, root.scrollHeight - root.clientHeight);
    return target => {
        const anchor = target.children[index];
        if (anchor && progress > 0 && progress < 1) {
            target.scrollTop += anchor.getBoundingClientRect().top - target.getBoundingClientRect().top - offset;
        } else {
            target.scrollTop = progress * (target.scrollHeight - target.clientHeight);
        }
    };
}

export function setViewMode(view, { remember = true, focus = true } = {}) {
    const preview = document.getElementById('notePreview');
    if (!preview || preview.hidden !== view) return;
    const editor = document.getElementById(state.isHtmlMode ? 'noteContentHtml' : 'noteContent');
    const restoreScroll = scrollPosition(view ? editor : preview);
    clearSearchHighlights();
    if (view) renderPreview(preview);
    const shell = preview.closest('.editor');
    shell.classList.toggle('view-mode', view);
    shell.querySelector('.toolbar').hidden = view;
    shell.querySelectorAll('.tag-editor').forEach(el => { el.inert = view; });
    document.getElementById('noteTitle').readOnly = view;
    document.getElementById('noteEditBtn').setAttribute('aria-pressed', String(!view));
    document.getElementById('noteViewBtn').setAttribute('aria-pressed', String(view));
    const mobileButton = document.getElementById('mobileNoteModeBtn');
    mobileButton.title = view ? 'Edit note' : 'Done editing';
    mobileButton.setAttribute('aria-label', mobileButton.title);
    editor.hidden = view;
    preview.hidden = !view;
    if (!view) preview.replaceChildren();
    applySearchHighlights(state.searchTerm);
    const target = view ? preview : editor;
    if (focus) target.focus({ preventScroll: true });
    restoreScroll(target);
    if (remember && !isMobileLayout()) {
        try { localStorage.setItem(preference, view ? 'view' : 'edit'); } catch { /* Storage unavailable */ }
    }
}

export function initViewMode() {
    const preview = document.getElementById('notePreview');
    const editor = document.getElementById('noteContent');
    document.getElementById('noteEditBtn').addEventListener('click', () => setViewMode(false));
    document.getElementById('noteViewBtn').addEventListener('click', () => setViewMode(true));
    document.getElementById('mobileNoteModeBtn').addEventListener('click', () => {
        setViewMode(preview.hidden);
    });
    editor.addEventListener('note-loaded', () => {
        if (isMobileLayout() && state.currentNote && preview.hidden) {
            setViewMode(true, { remember: false, focus: false });
            preview.scrollTop = 0;
            return;
        }
        if (preview.hidden) return;
        renderPreview(preview);
        preview.scrollTop = 0;
    });
    preview.addEventListener('dblclick', event => {
        if (isMobileLayout() || event.target.closest('button, a, summary')) return;
        // Highlighting splits text nodes. Map the clicked word by text offset.
        const selection = window.getSelection();
        let offset = 0;
        if (selection.rangeCount && preview.contains(selection.anchorNode)) {
            const range = selection.getRangeAt(0).cloneRange();
            range.collapse(true);
            range.setStart(preview, 0);
            offset = range.toString().length;
        }
        setViewMode(false);
        if (state.isHtmlMode) return;
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode;
            if (offset <= node.length) {
                selection.collapse(node, offset);
                break;
            }
            offset -= node.length;
        }
    });
    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.altKey || !event.shiftKey
            || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'p') return;
        if (document.querySelector('.modal-overlay[aria-hidden="false"], .global-search:not([hidden]), dialog[open]')) return;
        event.preventDefault();
        if (!event.repeat) setViewMode(preview.hidden);
    });
    function updateHint() {
        if (isMobileLayout()) preview.removeAttribute('aria-description');
        else preview.setAttribute('aria-description', 'Double-click to edit');
    }
    updateHint();
    window.addEventListener('resize', updateHint);
    if (isMobileLayout()) return;
    let preferredMode;
    try { preferredMode = localStorage.getItem(preference); } catch { /* Storage unavailable */ }
    if (preferredMode === 'view') setViewMode(true, { remember: false, focus: false });
}
