// Formatting toolbar event wiring, remaining commands, and editor listeners.
import { isHtmlMode } from './state.js';
import { handleSmartPaste } from './smart-paste.js';
import { toggleSectionCollapsible } from './collapsible-section.js';
import { setupHeadingContextMenu } from './heading-context-menu.js';
import { setupTableColumnContextMenu } from './table-column-width.js';
import { toggleTodoList } from './todos.js';
import { clearFormatting } from './toolbar-clear-format.js';
import { setupToolbarKeyboard } from './toolbar-keyboard.js';
import { insertLink } from './toolbar-link.js';
import { toggleSmallText } from './toolbar-small-text.js';
import {
    MAX_INDENT_LEVEL,
    deleteTextBeforeCaret,
    ensureEditorSelection,
    focusWithoutScroll,
    getEditorElement,
    getIndentLevel,
    getIndentTarget,
    getInsertCheckmark,
    getInsertDate,
    getTextNodeAndOffsetAtCaret,
    getTrackChanges,
    removeInlineTypingMarkers,
    replaceMobileDoubleSpace,
    resetEditorFormattingIfEmpty,
    restoreEditorSelection,
    saveEditorSelection,
    setIndentLevel,
    updateToolbarState
} from './toolbar-selection.js';

function runTrackChanges() {
    const trackChanges = getTrackChanges();
    if (trackChanges) trackChanges();
}

function scheduleTrackChanges() {
    const trackChanges = getTrackChanges();
    if (trackChanges) setTimeout(trackChanges, 0);
}

function runInsertDate() {
    const insertDate = getInsertDate();
    if (insertDate) insertDate();
}

function runInsertCheckmark() {
    const insertCheckmark = getInsertCheckmark();
    if (insertCheckmark) insertCheckmark();
}

export function setupFormattingToolbar() {
    const platform = navigator.userAgentData?.platform || navigator.platform || '';
    const primaryModifier = /mac|iphone|ipad|ipod/i.test(platform) ? '⌘' : 'Ctrl+';
    [
        ['boldBtn', 'Bold', 'B'],
        ['italicBtn', 'Italic', 'I'],
        ['underlineBtn', 'Underline', 'U']
    ].forEach(([id, label, key]) => {
        const button = document.getElementById(id);
        if (button) button.title = `${label} (${primaryModifier}${key})`;
    });

    const bindClickIfExists = (id, handler) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('pointerdown', (event) => {
            event.preventDefault();
            ensureEditorSelection();
        });
        el.addEventListener('click', handler);
    };

    const focusEditorAndSync = () => {
        const editor = getEditorElement();
        if (editor && document.activeElement !== editor) focusWithoutScroll(editor);
        saveEditorSelection();
        updateToolbarState();
        runTrackChanges();
    };

    setupHeadingContextMenu(getEditorElement(), focusEditorAndSync);
    setupTableColumnContextMenu(getEditorElement(), focusEditorAndSync);

    const toggleInlineFormat = (command, tagName) => {
        const editor = getEditorElement();
        if (!editor) return;

        const isEditorEmpty = (editor.textContent || '').replace(/\u200B/g, '').trim() === '';
        if (!isEditorEmpty) {
            document.execCommand(command, false, null);
            focusEditorAndSync();
            return;
        }

        if (document.queryCommandState(command)) {
            resetEditorFormattingIfEmpty(editor);
        } else {
            const block = document.createElement('p');
            const inline = document.createElement(tagName);
            const marker = document.createTextNode('\u200B');
            inline.appendChild(marker);
            block.appendChild(inline);
            editor.replaceChildren(block);

            const selection = window.getSelection();
            const range = document.createRange();
            range.setStart(marker, marker.data.length);
            range.collapse(true);
            selection?.removeAllRanges();
            selection?.addRange(range);
        }

        saveEditorSelection();
        focusEditorAndSync();
    };

    const adjustBlockIndentation = (delta) => {
        const editor = getEditorElement();
        const target = getIndentTarget(editor);
        if (!target) return false;

        const currentLevel = getIndentLevel(target);
        const nextLevel = Math.max(0, Math.min(MAX_INDENT_LEVEL, currentLevel + delta));
        if (nextLevel === currentLevel) return false;

        setIndentLevel(target, nextLevel);
        focusEditorAndSync();
        return true;
    };

    bindClickIfExists('boldBtn', () => {
        toggleInlineFormat('bold', 'strong');
    });

    bindClickIfExists('italicBtn', () => {
        toggleInlineFormat('italic', 'em');
    });

    bindClickIfExists('underlineBtn', () => {
        toggleInlineFormat('underline', 'u');
    });

    bindClickIfExists('smallTextBtn', () => toggleSmallText(focusEditorAndSync));

    bindClickIfExists('bulletListBtn', () => {
        document.execCommand('insertUnorderedList', false, null);
        focusEditorAndSync();
    });

    bindClickIfExists('todoListBtn', () => {
        toggleTodoList();
        focusEditorAndSync();
    });

    bindClickIfExists('numberedListBtn', () => {
        document.execCommand('insertOrderedList', false, null);
        focusEditorAndSync();
    });

    bindClickIfExists('outdentBtn', () => {
        adjustBlockIndentation(-1);
    });

    bindClickIfExists('indentBtn', () => {
        adjustBlockIndentation(1);
    });

    bindClickIfExists('horizontalRuleBtn', () => {
        document.execCommand('insertHorizontalRule', false, null);
        focusEditorAndSync();
    });

    bindClickIfExists('linkBtn', () => insertLink(focusEditorAndSync));

    const getCurrentBlockTag = () => {
        try {
            return String(document.queryCommandValue('formatBlock') || '')
                .toLowerCase()
                .replace(/[<>]/g, '');
        } catch {
            return '';
        }
    };

    const applyBlock = (tag, toggle = false) => {
        const nextTag = toggle && getCurrentBlockTag() === tag ? 'p' : tag;
        document.execCommand('formatBlock', false, nextTag);
        focusEditorAndSync();
    };

    const applyInlineShortcut = (key) => {
        if (!deleteTextBeforeCaret(2)) return false;

        if (key === '0') {
            clearFormatting(focusEditorAndSync);
        } else if (key === 'p') {
            applyBlock('p');
        } else if (key === '1') {
            applyBlock('h1');
        } else if (key === '2') {
            applyBlock('h2');
        } else if (key === '3') {
            applyBlock('h3');
        } else if (key === 'b') {
            document.execCommand('insertUnorderedList', false, null);
            focusEditorAndSync();
        } else if (key === 'n') {
            document.execCommand('insertOrderedList', false, null);
            focusEditorAndSync();
        } else if (key === 't') {
            toggleTodoList();
            focusEditorAndSync();
        } else if (key === 'c') {
            togglePre();
        } else if (key === 'd') {
            runInsertDate();
        } else if (key === 'v') {
            runInsertCheckmark();
        } else {
            return false;
        }

        runTrackChanges();
        return true;
    };

    const togglePre = () => {
        // Toggle: if we're already in <pre>, switch back to normal paragraph
        let currentBlock = '';
        try {
            currentBlock = String(document.queryCommandValue('formatBlock') || '').toLowerCase();
        } catch {
            currentBlock = '';
        }
        currentBlock = currentBlock.replace(/[<>]/g, '');
        document.execCommand('formatBlock', false, currentBlock === 'pre' ? 'p' : 'pre');
        focusEditorAndSync();
    };

    const closeParentDetails = (fromEl) => {
        if (!fromEl || typeof fromEl.closest !== 'function') return;
        const details = fromEl.closest('details');
        if (details && details.hasAttribute('open')) {
            details.removeAttribute('open');
        }
    };

    bindClickIfExists('h1Btn', () => applyBlock('h1', true));
    bindClickIfExists('h2Btn', () => applyBlock('h2', true));
    bindClickIfExists('h3Btn', () => applyBlock('h3', true));
    bindClickIfExists('clearFormatBtn', () => clearFormatting(focusEditorAndSync));
    bindClickIfExists('preBtn', togglePre);
    bindClickIfExists('collapsibleSectionBtn', () => {
        if (toggleSectionCollapsible(getEditorElement())) focusEditorAndSync();
    });

    // Mobile overflow menu buttons (same actions)
    bindClickIfExists('h1BtnMobile', (e) => {
        applyBlock('h1', true);
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('h2BtnMobile', (e) => {
        applyBlock('h2', true);
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('h3BtnMobile', (e) => {
        applyBlock('h3', true);
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('clearFormatBtnMobile', (e) => {
        clearFormatting(focusEditorAndSync);
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('preBtnMobile', (e) => {
        togglePre();
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('outdentBtnMobile', (e) => {
        adjustBlockIndentation(-1);
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('indentBtnMobile', (e) => {
        adjustBlockIndentation(1);
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('bulletListBtnMobile', (e) => {
        document.execCommand('insertUnorderedList', false, null);
        focusEditorAndSync();
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('underlineBtnMobile', (e) => {
        document.execCommand('underline', false, null);
        focusEditorAndSync();
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('horizontalRuleBtnMobile', (e) => {
        document.execCommand('insertHorizontalRule', false, null);
        focusEditorAndSync();
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('linkBtnMobile', (e) => {
        insertLink(focusEditorAndSync);
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('insertDateBtnMobile', (e) => {
        runInsertDate();
        focusEditorAndSync();
        closeParentDetails(e.currentTarget);
    });
    bindClickIfExists('insertCheckmarkBtnMobile', (e) => {
        runInsertCheckmark();
        focusEditorAndSync();
        closeParentDetails(e.currentTarget);
    });

    document.getElementById('insertDateBtn').addEventListener('click', () => {
        restoreEditorSelection();
        runInsertDate();
        runTrackChanges();
    });

    document.getElementById('insertCheckmarkBtn').addEventListener('click', () => {
        restoreEditorSelection();
        runInsertCheckmark();
        runTrackChanges();
    });

    const noteContent = getEditorElement();

    // On mobile, turn a second typed space into the conventional full stop + space.
    // `beforeinput` also covers on-screen keyboards, unlike keydown alone.
    noteContent.addEventListener('beforeinput', (e) => {
        replaceMobileDoubleSpace(noteContent, e);
    });

    setupToolbarKeyboard({ adjustBlockIndentation, scheduleTrackChanges });

    // Paste: plain text by default; Shift+Paste = paste with formatting
    noteContent.addEventListener('paste', async (e) => {
        if (typeof isHtmlMode === 'function' && isHtmlMode()) return;
        const handled = await handleSmartPaste(e);
        if (!handled) return;
        setTimeout(updateToolbarState, 0);
        runTrackChanges();
    });

    // Inline shortcuts:
    // - type ";0" to clear formatting
    // - type ";p" to convert the current block back to a paragraph
    // - type ";1", ";2", ";3" to apply H1/H2/H3
    // - type ";b", ";n", ";t", ";c" for bullet list, numbered list, todo list, code block
    // - type ";d" to insert date
    // - type ";v" to insert a checkmark
    // Update toolbar button states based on selection
    noteContent.addEventListener('input', () => {
        const editorEl = getEditorElement();
        removeInlineTypingMarkers(editorEl);
        resetEditorFormattingIfEmpty(editorEl);
        const selection = window.getSelection();
        if (selection && selection.rangeCount > 0) {
            const range = selection.getRangeAt(0);
            const { node, offset } = getTextNodeAndOffsetAtCaret(range);
            if (node && offset >= 2) {
                const shortcut = node.data.slice(offset - 2, offset);
                if (shortcut.length === 2 && shortcut[0] === ';' && ['0', 'p', '1', '2', '3', 'b', 'n', 't', 'c', 'd', 'v'].includes(shortcut[1])) {
                    applyInlineShortcut(shortcut[1]);
                    return;
                }
            }
        }
        saveEditorSelection();
        updateToolbarState();
    });
    document.addEventListener('selectionchange', updateToolbarState);
    noteContent.addEventListener('mouseup', () => {
        saveEditorSelection();
        updateToolbarState();
    });
    noteContent.addEventListener('keyup', () => {
        saveEditorSelection();
        updateToolbarState();
    });
    noteContent.addEventListener('focus', saveEditorSelection);

    // Handle Ctrl/Cmd+click on links to open them
    noteContent.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey) {
            const link = e.target.closest('a');
            if (link && link.href) {
                e.preventDefault();
                window.open(link.href, '_blank', 'noopener,noreferrer');
            }
        }
    });

    // Track modifier key (Cmd/Ctrl) to change cursor on links
    const editor = document.querySelector('.editor');
    const handleModifierKeyDown = (e) => {
        if (e.ctrlKey || e.metaKey) {
            editor?.classList.add('modifier-key-pressed');
        }
    };
    const handleModifierKeyUp = (e) => {
        if (!e.ctrlKey && !e.metaKey) {
            editor?.classList.remove('modifier-key-pressed');
        }
    };

    // Listen for modifier keys globally (not just in editor)
    document.addEventListener('keydown', handleModifierKeyDown);
    document.addEventListener('keyup', handleModifierKeyUp);

    // Also handle when mouse leaves the window (user releases key outside)
    window.addEventListener('blur', () => {
        editor?.classList.remove('modifier-key-pressed');
    });
}
