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
const BLOCK_TAGS = new Set([
    'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl',
    'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
    'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'
]);
const collapseDisplayWhitespace = text => text.replace(/[\t\n\f\r ]+/g, ' ');
const trimDisplayWhitespace = text => text.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
const escapeHtmlText = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function removeUnusedDivs(root) {
    const meaningfulChildren = node => Array.from(node.childNodes).filter(child =>
        child.nodeType === Node.ELEMENT_NODE
        || (child.nodeType === Node.TEXT_NODE && !/^[\t\n\r ]*$/.test(child.data)));
    // Work from the inside out so nested redundant wrappers disappear in one pass.
    const candidates = Array.from(root.querySelectorAll('div')).reverse().filter(div =>
        !div.hasAttributes() && !div.closest('pre, code, script, style, textarea, svg, math'));
    // Remove empty siblings first, so a heading's remaining wrapper is recognized.
    for (const div of candidates) {
        if (!meaningfulChildren(div).length) div.remove();
    }
    for (const div of candidates) {
        if (!div.parentNode) continue;
        const children = meaningfulChildren(div);
        const parent = div.parentElement;
        const soleChild = parent && meaningfulChildren(parent).length === 1;
        const parentDefinesBlock = parent?.matches('div, h1, h2, h3, h4, h5, h6, p, li, td, th, blockquote, summary');
        const flowParent = div.parentNode === root
            || parent?.matches('div, li, td, th, blockquote, details, summary, article, section, main');
        const onlyBlocks = children.every(child => child.nodeType === Node.ELEMENT_NODE
            && BLOCK_TAGS.has(child.localName));
        if ((soleChild && parentDefinesBlock) || (flowParent && onlyBlocks)) {
            div.replaceWith(...div.childNodes);
        }
    }
}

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

export function formatHtmlForDisplay(html, { cleanDivs = false } = {}) {
    const input = String(html ?? '');
    try {
        const template = document.createElement('template');
        template.innerHTML = input;
        if (cleanDivs) removeUnusedDivs(template.content);
        return trimDisplayWhitespace(serializeNodesForDisplay(Array.from(template.content.childNodes)));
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
        const collapsed = trimDisplayWhitespace(collapseDisplayWhitespace(value));
        return collapsed ? `${'  '.repeat(depth)}${escapeHtmlText(collapsed)}` : '';
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    const indent = '  '.repeat(depth);
    if (PRESERVE_HTML_TAGS.has(tag)) return indent + serializePreservingWhitespace(node, true);
    const attrs = Array.from(node.attributes)
        .map((attr) => `${attr.name}="${escapeHtmlText(attr.value).replace(/"/g, '&quot;')}"`)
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
        const inlineContent = trimDisplayWhitespace(children.map((child) => serializeInlineNode(child)).join(''));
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
        return escapeHtmlText(collapseDisplayWhitespace(node.textContent || ''));
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    if (PRESERVE_HTML_TAGS.has(tag)) return node.outerHTML;
    const attrs = Array.from(node.attributes)
        .map((attr) => `${attr.name}="${escapeHtmlText(attr.value).replace(/"/g, '&quot;')}"`)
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

    const formatted = formatHtmlForDisplay(htmlEl.value, { cleanDivs: true });
    htmlEl.value = formatted;
    state.htmlModeRawHtml = formatted;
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
