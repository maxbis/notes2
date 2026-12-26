// Editor HTML management and HTML mode handling
import state from './state.js';
import {
    applySearchHighlights,
    clearSearchHighlights,
    getEditorHtmlWithoutSearchHighlights
} from './search-highlights.js';
import { normalizeTodoItems } from './todos.js';

const INLINE_TAGS = new Set([
    'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'dfn', 'em',
    'i', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub',
    'sup', 'time', 'u', 'var', 'wbr'
]);
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const PRESERVE_HTML_TAGS = new Set(['pre', 'code']);

export function getEditorHtml() {
    if (state.isHtmlMode) {
        // IMPORTANT: return the canonical (unformatted) HTML string.
        // The textarea may contain a pretty-printed display version.
        if (typeof state.htmlModeRawHtml === 'string') return state.htmlModeRawHtml;
        const htmlEl = document.getElementById('noteContentHtml');
        return htmlEl ? htmlEl.value : '';
    }
    const editor = document.getElementById('noteContent');
    if (!editor) return '';

    const text = editor.textContent || '';
    const hasOnlyInlineTypingMarkers = text.includes('\u200B')
        && text.replace(/\u200B/g, '').trim() === '';
    return hasOnlyInlineTypingMarkers
        ? EMPTY_EDITOR_HTML
        : getEditorHtmlWithoutSearchHighlights(editor);
}

// The HTML parser strips the first newline after <pre>. Restore it in
// serialized markup without modifying the live editor or its selection.
function serializePreservingWhitespace(root, outer = false) {
    const preBlocks = el => el.matches('pre') ? [el] : Array.from(el.querySelectorAll('pre'));
    const startsWithNewline = pre => pre.firstChild?.nodeType === Node.TEXT_NODE
        && pre.firstChild.data.startsWith('\n');
    if (preBlocks(root).some(startsWithNewline)) {
        root = root.cloneNode(true);
        for (const pre of preBlocks(root)) {
            if (startsWithNewline(pre)) pre.firstChild.insertData(0, '\n');
        }
    }
    return outer ? root.outerHTML : root.innerHTML;
}

export function formatHtmlForDisplay(html) {
    const input = String(html ?? '');
    try {
        const template = document.createElement('template');
        template.innerHTML = input;
        return serializeNodesForDisplay(Array.from(template.content.childNodes)).trim();
    } catch { /* ignore */ }
    return input;
}

function serializeNodesForDisplay(nodes, depth = 0) {
    return nodes
        .map((node) => serializeNodeForDisplay(node, depth))
        .filter(Boolean)
        .join('\n');
}

function serializeNodeForDisplay(node, depth = 0) {
    if (node.nodeType === Node.TEXT_NODE) {
        const value = node.textContent || '';
        const collapsed = value.replace(/\s+/g, ' ').trim();
        return collapsed ? `${'  '.repeat(depth)}${collapsed}` : '';
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    const indent = '  '.repeat(depth);
    if (PRESERVE_HTML_TAGS.has(tag)) return indent + serializePreservingWhitespace(node, true);
    const attrs = Array.from(node.attributes)
        .map((attr) => `${attr.name}="${attr.value.replace(/"/g, '&quot;')}"`)
        .join(' ');
    const openTag = attrs ? `<${tag} ${attrs}>` : `<${tag}>`;

    if (VOID_TAGS.has(tag)) {
        return `${indent}${openTag}`;
    }

    const children = Array.from(node.childNodes);
    if (!children.length) {
        return `${indent}${openTag}</${tag}>`;
    }

    const inlineOnly = children.every(isInlineDisplayNode);
    if (inlineOnly) {
        const inlineContent = children.map((child) => serializeInlineNode(child)).join('').trim();
        return `${indent}${openTag}${inlineContent}</${tag}>`;
    }

    const childContent = children
        .map((child) => serializeNodeForDisplay(child, depth + 1))
        .filter(Boolean)
        .join('\n');
    return `${indent}${openTag}\n${childContent}\n${indent}</${tag}>`;
}

function serializeInlineNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
        return (node.textContent || '').replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    if (PRESERVE_HTML_TAGS.has(tag)) return node.outerHTML;
    const attrs = Array.from(node.attributes)
        .map((attr) => `${attr.name}="${attr.value.replace(/"/g, '&quot;')}"`)
        .join(' ');
    const openTag = attrs ? `<${tag} ${attrs}>` : `<${tag}>`;

    if (VOID_TAGS.has(tag)) return openTag;

    const content = Array.from(node.childNodes).map((child) => serializeInlineNode(child)).join('');
    return `${openTag}${content}</${tag}>`;
}

function isInlineDisplayNode(node) {
    return node.nodeType !== Node.ELEMENT_NODE || INLINE_TAGS.has(node.tagName.toLowerCase());
}

export function formatHtmlModeTextarea() {
    const htmlEl = document.getElementById('noteContentHtml');
    if (!htmlEl) return;

    const formatted = formatHtmlForDisplay(htmlEl.value);
    htmlEl.value = formatted;
    state.htmlModeRawHtml = formatted;
    state.htmlModeDirty = true;
}

function updateHtmlModeToolbar(isHtmlModeActive) {
    const richTextGroup = document.querySelector('.toolbar-group[aria-label="Inline formatting"]');
    const structureGroup = document.querySelector('.toolbar-group[aria-label="Lists and indentation"]');
    const headingGroup = document.querySelector('.toolbar-group.desktop-only[aria-label="Headings and code"]');
    const insertGroup = document.querySelector('.toolbar-group[aria-label="Insert"]');

    [richTextGroup, structureGroup, headingGroup, insertGroup].forEach((el) => {
        if (!el) return;
        el.hidden = !!isHtmlModeActive;
    });
}

// Empty editor content: use a single <p> so Enter and block behavior work (contenteditable needs a block).
const EMPTY_EDITOR_HTML = '<p><br></p>';

export function setEditorHtml(html) {
    clearTimeout(state.changeCheckTimer);
    state.changeCheckTimer = null;
    const editor = document.getElementById('noteContent');
    const htmlEl = document.getElementById('noteContentHtml');
    const raw = String(html ?? '').trim();
    state.htmlModeRawHtml = raw === '' ? EMPTY_EDITOR_HTML : raw;
    state.htmlModeDirty = false;

    if (editor) {
        editor.innerHTML = state.htmlModeRawHtml;
        normalizeTodoItems(editor);
    }
    if (htmlEl) {
        htmlEl.value = state.isHtmlMode ? formatHtmlForDisplay(state.htmlModeRawHtml) : state.htmlModeRawHtml;
    }
    editor?.dispatchEvent(new Event('note-loaded'));
    applySearchHighlights(state.searchTerm);
}

export function setHtmlMode(enabled, { focus = true } = {}) {
    if (enabled) clearSearchHighlights();
    state.isHtmlMode = !!enabled;
    const editor = document.getElementById('noteContent');
    const htmlEl = document.getElementById('noteContentHtml');
    const btn = document.getElementById('htmlModeBtn');
    const formatBtn = document.getElementById('formatHtmlBtn');
    const btnMobile = document.getElementById('htmlModeBtnMobile');
    if (!editor || !htmlEl || !btn) return;

    if (state.isHtmlMode) {
        state.htmlModeDirty = false;
        state.htmlModeRawHtml = serializePreservingWhitespace(editor);
        htmlEl.value = formatHtmlForDisplay(state.htmlModeRawHtml);
        htmlEl.hidden = false;
        editor.hidden = true;
        updateHtmlModeToolbar(true);
        btn.classList.add('active');
        if (formatBtn) formatBtn.hidden = false;
        if (btnMobile) btnMobile.classList.add('active');
        if (focus) htmlEl.focus();
    } else {
        // If the user edited the textarea, `htmlModeRawHtml` is updated on input.
        // If they did not, keep the original raw HTML (not the formatted display string).
        editor.innerHTML = state.htmlModeRawHtml;
        normalizeTodoItems(editor);
        editor.hidden = false;
        htmlEl.hidden = true;
        applySearchHighlights(state.searchTerm);
        updateHtmlModeToolbar(false);
        btn.classList.remove('active');
        if (formatBtn) formatBtn.hidden = true;
        if (btnMobile) btnMobile.classList.remove('active');
        if (focus) editor.focus();
    }
}
