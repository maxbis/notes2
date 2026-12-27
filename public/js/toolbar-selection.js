// Toolbar selection, caret, and editor-state helpers.
import { isMobileLayout } from './utils.js';
import { isHtmlMode } from './state.js';
import { isSelectionInTodoList } from './todos.js';
import { getSectionHeading, getSummarySection } from './collapsible-section.js';

let trackChanges = null;
let showLinkDialog = null;
let insertDate = null;
let insertCheckmark = null;
let lastEditorRange = null;

export function initToolbar(deps) {
    trackChanges = deps.trackChanges;
    showLinkDialog = deps.showLinkDialog;
    insertDate = deps.insertDate;
    insertCheckmark = deps.insertCheckmark;
}

export function getTrackChanges() {
    return trackChanges;
}

export function getShowLinkDialog() {
    return showLinkDialog;
}

export function getInsertDate() {
    return insertDate;
}

export function getInsertCheckmark() {
    return insertCheckmark;
}

export function getTextNodeAndOffsetAtCaret(range) {
    const container = range.startContainer;
    const offset = range.startOffset;

    // Common case: caret is inside a text node
    if (container && container.nodeType === Node.TEXT_NODE) {
        return { node: container, offset };
    }

    // Fallback: caret is in an element node, try to find a nearby text node
    if (!container || container.nodeType !== Node.ELEMENT_NODE) {
        return { node: null, offset: 0 };
    }

    // Try text node immediately before the caret position
    const childBefore = offset > 0 ? container.childNodes[offset - 1] : null;
    if (childBefore) {
        const lastText = findLastTextNode(childBefore);
        if (lastText) return { node: lastText, offset: lastText.data.length };
    }

    return { node: null, offset: 0 };
}

export function deleteTextBeforeCaret(count) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || count <= 0) return false;

    const range = selection.getRangeAt(0);
    if (!range.collapsed) return false;

    const { node, offset } = getTextNodeAndOffsetAtCaret(range);
    if (!node || offset < count) return false;

    const deleteRange = document.createRange();
    deleteRange.setStart(node, offset - count);
    deleteRange.setEnd(node, offset);
    deleteRange.deleteContents();

    const newRange = document.createRange();
    newRange.setStart(node, offset - count);
    newRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(newRange);

    return true;
}

function findLastTextNode(node) {
    if (!node) return null;
    if (node.nodeType === Node.TEXT_NODE) return node;
    // Walk backwards through descendants
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
        const found = findLastTextNode(node.childNodes[i]);
        if (found) return found;
    }
    return null;
}

export function replaceMobileDoubleSpace(editor, event) {
    if (isHtmlMode() || !isMobileLayout() || event.inputType !== 'insertText' || event.data !== ' ' || event.isComposing) {
        return false;
    }

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return false;

    const range = selection.getRangeAt(0);
    if (!range.collapsed || !editor.contains(range.startContainer)) return false;

    const { node, offset } = getTextNodeAndOffsetAtCaret(range);
    if (!node || offset < 1 || !/[ \u00a0]/.test(node.data[offset - 1])) return false;

    const parent = node.parentElement;
    if (parent && parent.closest('pre, code')) return false;

    event.preventDefault();

    const replacementRange = document.createRange();
    replacementRange.setStart(node, offset - 1);
    replacementRange.setEnd(node, offset);
    selection.removeAllRanges();
    selection.addRange(replacementRange);

    let replaced = false;
    try {
        replaced = document.execCommand('insertText', false, '. ');
    } catch {
        replaced = false;
    }

    if (!replaced) {
        replacementRange.deleteContents();
        const replacement = document.createTextNode('. ');
        replacementRange.insertNode(replacement);
        replacementRange.setStartAfter(replacement);
        replacementRange.collapse(true);
        selection.removeAllRanges();
        selection.addRange(replacementRange);
        editor.dispatchEvent(new Event('input', { bubbles: true }));
    }

    saveEditorSelection();
    updateToolbarState();
    if (trackChanges) trackChanges();

    return true;
}

const BLOCK_TAG_NAMES = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'PRE', 'LI', 'BLOCKQUOTE', 'TD', 'TH']);
const EMPTY_EDITOR_HTML = '<p><br></p>';
export const MAX_INDENT_LEVEL = 4;

export function getBlockElement(container, editorRoot) {
    let node = container && container.nodeType === Node.TEXT_NODE ? container.parentElement : container;
    while (node && node !== editorRoot) {
        if (node.nodeType === Node.ELEMENT_NODE && BLOCK_TAG_NAMES.has(node.tagName)) {
            return node;
        }
        node = node.parentElement;
    }
    return node || editorRoot;
}

export function resetEditorFormattingIfEmpty(editor) {
    if (!editor) return false;

    const text = (editor.textContent || '').replace(/\u200B/g, '').trim();
    if (text !== '') return false;

    editor.innerHTML = EMPTY_EDITOR_HTML;

    const selection = window.getSelection();
    const range = document.createRange();
    const target = editor.querySelector('p') || editor;
    range.selectNodeContents(target);
    range.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(range);

    return true;
}

export function removeInlineTypingMarkers(editor) {
    if (!editor || !(editor.textContent || '').includes('\u200B')) return;

    const selection = window.getSelection();
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const caretNode = range && range.collapsed ? range.startContainer : null;
    const caretOffset = range && range.collapsed ? range.startOffset : 0;
    let nextCaretOffset = caretOffset;

    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    textNodes.forEach((node) => {
        if (!node.data.includes('\u200B')) return;
        if (node === caretNode) {
            const markersBeforeCaret = (node.data.slice(0, caretOffset).match(/\u200B/g) || []).length;
            nextCaretOffset = Math.max(0, caretOffset - markersBeforeCaret);
        }
        node.data = node.data.replace(/\u200B/g, '');
    });

    if (caretNode && editor.contains(caretNode)) {
        const nextRange = document.createRange();
        nextRange.setStart(caretNode, Math.min(nextCaretOffset, caretNode.data.length));
        nextRange.collapse(true);
        selection.removeAllRanges();
        selection.addRange(nextRange);
    }
}

function getSelectionElement() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;

    const range = selection.getRangeAt(0);
    const container = range.startContainer;
    if (!container) return null;

    return container.nodeType === Node.TEXT_NODE ? container.parentElement : container;
}

export function getSmallTextElement(node, editor) {
    const element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    const small = element?.closest?.('small');
    return small && editor?.contains(small) ? small : null;
}

function unwrapElement(element) {
    if (!element?.parentNode) return;
    element.replaceWith(...Array.from(element.childNodes));
}

export function unwrapSmallTextInFragment(fragment) {
    fragment.querySelectorAll?.('small').forEach(unwrapElement);
}

export function wrapSmallTextFragment(fragment) {
    const hasContent = !!fragment
        && ((fragment.textContent || '').length > 0 || !!fragment.querySelector?.('br'));
    if (!hasContent) return null;
    const wrapper = document.createElement('small');
    wrapper.appendChild(fragment);
    return wrapper;
}

export function getIndentTarget(editor) {
    const element = getSelectionElement();
    if (!element || !editor) return null;

    const block = getBlockElement(element, editor);
    if (!block || block === editor) return null;

    return block;
}

export function getIndentLevel(element) {
    if (!element || !element.classList) return 0;
    for (let level = MAX_INDENT_LEVEL; level >= 1; level--) {
        if (element.classList.contains(`indent-${level}`)) {
            return level;
        }
    }
    return 0;
}

export function setIndentLevel(element, level) {
    if (!element || !element.classList) return;
    for (let current = 1; current <= MAX_INDENT_LEVEL; current++) {
        element.classList.remove(`indent-${current}`);
    }
    if (level > 0) {
        element.classList.add(`indent-${level}`);
    }
}

function setButtonEnabled(btn, enabled) {
    if (!btn) return;
    btn.disabled = !enabled;
    btn.setAttribute('aria-disabled', enabled ? 'false' : 'true');
}

export function getEditorElement() {
    return document.getElementById('noteContent');
}

export function focusWithoutScroll(element) {
    if (!element || typeof element.focus !== 'function') return;
    try {
        element.focus({ preventScroll: true });
    } catch {
        element.focus();
    }
}

function getScrollSnapshot() {
    const scrollingElement = document.scrollingElement || document.documentElement;
    return {
        windowX: window.scrollX,
        windowY: window.scrollY,
        documentTop: scrollingElement ? scrollingElement.scrollTop : 0,
        documentLeft: scrollingElement ? scrollingElement.scrollLeft : 0
    };
}

function restoreScrollSnapshot(snapshot) {
    if (!snapshot) return;
    const scrollingElement = document.scrollingElement || document.documentElement;
    if (scrollingElement) {
        scrollingElement.scrollTop = snapshot.documentTop;
        scrollingElement.scrollLeft = snapshot.documentLeft;
    }
    window.scrollTo(snapshot.windowX, snapshot.windowY);
}

export function saveEditorSelection() {
    const editor = getEditorElement();
    const selection = window.getSelection();
    if (!editor || !selection || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    const commonAncestor = range.commonAncestorContainer;
    if (!commonAncestor) return;

    const isInsideEditor = commonAncestor === editor
        || (commonAncestor.nodeType === Node.ELEMENT_NODE && editor.contains(commonAncestor))
        || (commonAncestor.nodeType === Node.TEXT_NODE && editor.contains(commonAncestor.parentNode));

    if (!isInsideEditor) return;
    lastEditorRange = range.cloneRange();
}

export function restoreEditorSelection() {
    const editor = getEditorElement();
    if (!editor || !lastEditorRange) return false;

    const commonAncestor = lastEditorRange.commonAncestorContainer;
    const isInsideEditor = commonAncestor === editor
        || (commonAncestor.nodeType === Node.ELEMENT_NODE && editor.contains(commonAncestor))
        || (commonAncestor.nodeType === Node.TEXT_NODE && editor.contains(commonAncestor.parentNode));
    if (!isInsideEditor) return false;

    const scrollSnapshot = getScrollSnapshot();
    focusWithoutScroll(editor);
    const selection = window.getSelection();
    if (!selection) return false;
    selection.removeAllRanges();
    selection.addRange(lastEditorRange.cloneRange());
    restoreScrollSnapshot(scrollSnapshot);
    return true;
}

export function ensureEditorSelection() {
    if (restoreEditorSelection()) return true;

    const editor = getEditorElement();
    const selection = window.getSelection();
    if (!editor || !selection) return false;

    const scrollSnapshot = getScrollSnapshot();
    focusWithoutScroll(editor);

    const range = document.createRange();
    const target = editor.querySelector('p') || editor;
    range.selectNodeContents(target);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    lastEditorRange = range.cloneRange();

    restoreScrollSnapshot(scrollSnapshot);
    return true;
}

export function updateToolbarState() {
    const editor = getEditorElement();
    if (!editor) return;

    const selection = window.getSelection();
    const anchorNode = selection && selection.anchorNode ? selection.anchorNode : null;
    const isInEditor = document.activeElement === editor || (anchorNode && editor.contains(anchorNode));
    const sectionButton = document.getElementById('collapsibleSectionBtn');
    const isSummary = isInEditor && !!getSummarySection(editor);
    setButtonEnabled(sectionButton, isInEditor && (isSummary || !!getSectionHeading(editor)));
    if (sectionButton) {
        const label = isSummary ? 'Remove collapsible section' : 'Make heading section collapsible';
        sectionButton.title = label;
        sectionButton.setAttribute('aria-label', label);
        sectionButton.setAttribute('aria-pressed', String(isSummary));
        sectionButton.classList.toggle('active', isSummary);
    }
    if (isInEditor) saveEditorSelection();
    if (!isInEditor) return;

    const boldBtn = document.getElementById('boldBtn');
    const italicBtn = document.getElementById('italicBtn');
    const underlineBtn = document.getElementById('underlineBtn');
    const underlineBtnMobile = document.getElementById('underlineBtnMobile');
    const smallTextBtn = document.getElementById('smallTextBtn');
    const bulletListBtn = document.getElementById('bulletListBtn');
    const bulletListBtnMobile = document.getElementById('bulletListBtnMobile');
    const numberedListBtn = document.getElementById('numberedListBtn');
    const todoListBtn = document.getElementById('todoListBtn');
    const outdentBtn = document.getElementById('outdentBtn');
    const indentBtn = document.getElementById('indentBtn');
    const h1Btn = document.getElementById('h1Btn');
    const h2Btn = document.getElementById('h2Btn');
    const h3Btn = document.getElementById('h3Btn');
    const preBtn = document.getElementById('preBtn');
    const outdentBtnMobile = document.getElementById('outdentBtnMobile');
    const indentBtnMobile = document.getElementById('indentBtnMobile');
    const h1BtnMobile = document.getElementById('h1BtnMobile');
    const h2BtnMobile = document.getElementById('h2BtnMobile');
    const h3BtnMobile = document.getElementById('h3BtnMobile');
    const preBtnMobile = document.getElementById('preBtnMobile');

    const setPressed = (btn, pressed) => {
        if (!btn) return;
        btn.classList.toggle('active', !!pressed);
        // Helps screen readers; also matches the "toggle" mental model.
        btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    };

    setPressed(boldBtn, document.queryCommandState('bold'));
    setPressed(italicBtn, document.queryCommandState('italic'));
    setPressed(underlineBtn, document.queryCommandState('underline'));
    setPressed(underlineBtnMobile, document.queryCommandState('underline'));
    setPressed(smallTextBtn, !!getSmallTextElement(anchorNode, editor));

    const isEditorEmpty = (editor.textContent || '').replace(/\u200B/g, '').trim() === '';
    if (isEditorEmpty) {
        setPressed(bulletListBtn, false);
        setPressed(bulletListBtnMobile, false);
        setPressed(numberedListBtn, false);
        setPressed(todoListBtn, false);
        setPressed(smallTextBtn, false);
        setPressed(h1Btn, false);
        setPressed(h2Btn, false);
        setPressed(h3Btn, false);
        setPressed(preBtn, false);
        setPressed(h1BtnMobile, false);
        setPressed(h2BtnMobile, false);
        setPressed(h3BtnMobile, false);
        setPressed(preBtnMobile, false);
        return;
    }

    const isTodoList = isSelectionInTodoList(editor, anchorNode);
    setPressed(bulletListBtn, !isTodoList && document.queryCommandState('insertUnorderedList'));
    setPressed(bulletListBtnMobile, !isTodoList && document.queryCommandState('insertUnorderedList'));
    setPressed(numberedListBtn, document.queryCommandState('insertOrderedList'));
    setPressed(todoListBtn, isTodoList);

    const indentTarget = getIndentTarget(editor);
    const indentLevel = getIndentLevel(indentTarget);
    setButtonEnabled(outdentBtn, !!indentTarget && indentLevel > 0);
    setButtonEnabled(indentBtn, !!indentTarget && indentLevel < MAX_INDENT_LEVEL);
    setButtonEnabled(outdentBtnMobile, !!indentTarget && indentLevel > 0);
    setButtonEnabled(indentBtnMobile, !!indentTarget && indentLevel < MAX_INDENT_LEVEL);

    let block = '';
    try {
        block = String(document.queryCommandValue('formatBlock') || '').toLowerCase();
    } catch {
        block = '';
    }
    // Browsers vary: sometimes it's "h1", sometimes "<h1>"
    block = block.replace(/[<>]/g, '');

    const isH1 = block === 'h1';
    const isH2 = block === 'h2';
    const isH3 = block === 'h3';
    const isPre = block === 'pre';

    setPressed(h1Btn, isH1);
    setPressed(h2Btn, isH2);
    setPressed(h3Btn, isH3);
    setPressed(preBtn, isPre);
    setPressed(h1BtnMobile, isH1);
    setPressed(h2BtnMobile, isH2);
    setPressed(h3BtnMobile, isH3);
    setPressed(preBtnMobile, isPre);
}
