// Formatting toolbar event wiring, commands, and keyboard UX.
import { escapeHtml } from './utils.js';
import { isHtmlMode } from './state.js';
import { handleSmartPaste } from './smart-paste.js';
import { toggleSectionCollapsible } from './collapsible-section.js';
import { setupHeadingContextMenu } from './heading-context-menu.js';
import { setupTableColumnContextMenu } from './table-column-width.js';
import {
    clearTodoFormattingForSelection,
    normalizeTodoItems,
    runWithoutTodoNormalization,
    toggleTodoList
} from './todos.js';
import {
    MAX_INDENT_LEVEL,
    deleteTextBeforeCaret,
    ensureEditorSelection,
    focusWithoutScroll,
    getBlockElement,
    getEditorElement,
    getIndentLevel,
    getIndentTarget,
    getInsertCheckmark,
    getInsertDate,
    getShowLinkDialog,
    getSmallTextElement,
    getTextNodeAndOffsetAtCaret,
    getTrackChanges,
    removeInlineTypingMarkers,
    replaceMobileDoubleSpace,
    resetEditorFormattingIfEmpty,
    restoreEditorSelection,
    saveEditorSelection,
    setIndentLevel,
    unwrapSmallTextInFragment,
    updateToolbarState,
    wrapSmallTextFragment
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

    const toggleSmallText = () => {
        const editor = getEditorElement();
        const selection = window.getSelection();
        if (!editor || !selection || selection.rangeCount === 0) return;

        const range = selection.getRangeAt(0);
        const commonAncestor = range.commonAncestorContainer;
        const isInsideEditor = commonAncestor === editor
            || (commonAncestor.nodeType === Node.ELEMENT_NODE && editor.contains(commonAncestor))
            || (commonAncestor.nodeType === Node.TEXT_NODE && editor.contains(commonAncestor.parentNode));
        if (!isInsideEditor) return;

        const small = getSmallTextElement(range.startContainer, editor);
        const selectionEndsInSameSmall = small && getSmallTextElement(range.endContainer, editor) === small;

        if (selectionEndsInSameSmall) {
            if (range.collapsed) {
                const marker = document.createElement('span');
                const markerRange = range.cloneRange();
                markerRange.insertNode(marker);

                const beforeRange = document.createRange();
                beforeRange.selectNodeContents(small);
                beforeRange.setEndBefore(marker);
                const afterRange = document.createRange();
                afterRange.selectNodeContents(small);
                afterRange.setStartAfter(marker);

                const beforeSmall = wrapSmallTextFragment(beforeRange.cloneContents());
                const afterSmall = wrapSmallTextFragment(afterRange.cloneContents());
                const caretMarker = document.createTextNode('\u200B');
                small.replaceWith(...[beforeSmall, caretMarker, afterSmall].filter(Boolean));

                const nextRange = document.createRange();
                nextRange.setStart(caretMarker, caretMarker.data.length);
                nextRange.collapse(true);
                selection.removeAllRanges();
                selection.addRange(nextRange);
            } else {
                const startMarker = document.createElement('span');
                const endMarker = document.createElement('span');
                const endRange = range.cloneRange();
                endRange.collapse(false);
                endRange.insertNode(endMarker);
                const startRange = range.cloneRange();
                startRange.collapse(true);
                startRange.insertNode(startMarker);

                const beforeRange = document.createRange();
                beforeRange.selectNodeContents(small);
                beforeRange.setEndBefore(startMarker);
                const selectedRange = document.createRange();
                selectedRange.setStartAfter(startMarker);
                selectedRange.setEndBefore(endMarker);
                const afterRange = document.createRange();
                afterRange.selectNodeContents(small);
                afterRange.setStartAfter(endMarker);

                const beforeSmall = wrapSmallTextFragment(beforeRange.cloneContents());
                const selectedContents = selectedRange.cloneContents();
                unwrapSmallTextInFragment(selectedContents);
                const afterSmall = wrapSmallTextFragment(afterRange.cloneContents());
                const selectionStart = document.createElement('span');
                const selectionEnd = document.createElement('span');
                small.replaceWith(
                    ...[beforeSmall, selectionStart, selectedContents, selectionEnd, afterSmall].filter(Boolean)
                );

                const selectionParent = selectionStart.parentNode;
                const selectionStartOffset = Array.prototype.indexOf.call(
                    selectionParent.childNodes,
                    selectionStart
                );
                const selectionEndOffset = Array.prototype.indexOf.call(
                    selectionParent.childNodes,
                    selectionEnd
                );
                selectionEnd.remove();
                selectionStart.remove();
                const nextRange = document.createRange();
                nextRange.setStart(selectionParent, selectionStartOffset);
                nextRange.setEnd(selectionParent, selectionEndOffset - 1);
                selection.removeAllRanges();
                selection.addRange(nextRange);
            }
        } else if (range.collapsed) {
            const wrapper = document.createElement('small');
            const marker = document.createTextNode('\u200B');
            wrapper.appendChild(marker);
            range.insertNode(wrapper);

            const nextRange = document.createRange();
            nextRange.setStart(marker, marker.data.length);
            nextRange.collapse(true);
            selection.removeAllRanges();
            selection.addRange(nextRange);
        } else {
            const contents = range.extractContents();
            unwrapSmallTextInFragment(contents);
            const wrapper = document.createElement('small');
            wrapper.appendChild(contents);
            range.insertNode(wrapper);

            const nextRange = document.createRange();
            nextRange.selectNodeContents(wrapper);
            selection.removeAllRanges();
            selection.addRange(nextRange);
        }

        focusEditorAndSync();
    };

    const adjustBlockIndentation = (delta) => {
        const editor = document.getElementById('noteContent');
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

    bindClickIfExists('smallTextBtn', toggleSmallText);
    
    document.getElementById('bulletListBtn').addEventListener('click', () => {
        document.execCommand('insertUnorderedList', false, null);
        focusEditorAndSync();
    });

    bindClickIfExists('todoListBtn', () => {
        toggleTodoList();
        focusEditorAndSync();
    });
    
    document.getElementById('numberedListBtn').addEventListener('click', () => {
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
    
    const insertLink = async () => {
        const selection = window.getSelection();
        
        // Check if selection is inside a link (even if collapsed)
        let existingLink = null;
        let selectedText = '';
        let savedRange = null;
        let existingUrl = '';
        let existingTitle = '';
        
        if (selection.rangeCount > 0) {
            const range = selection.getRangeAt(0);
            savedRange = range.cloneRange();
            
            // Check if anchor node is inside a link
            const anchorNode = selection.anchorNode;
            if (anchorNode) {
                // Find the closest link element
                const node = anchorNode.nodeType === Node.TEXT_NODE ? anchorNode.parentElement : anchorNode;
                existingLink = node.closest ? node.closest('a') : null;
                
                if (existingLink) {
                    // Extract existing link data
                    existingUrl = existingLink.href || existingLink.getAttribute('href') || '';
                    existingTitle = existingLink.textContent || existingLink.innerText || '';
                    selectedText = existingTitle;
                } else if (!selection.isCollapsed) {
                    // Text is selected but not inside a link
                    selectedText = range.toString();
                }
            }
        }
        
        // Show dialog with existing link data if available
        const showLinkDialog = getShowLinkDialog();
        const result = await showLinkDialog(selectedText, existingUrl);
        
        if (!result || !result.url || !result.url.trim()) {
            return; // User cancelled or didn't provide URL
        }
        
        const title = result.title && result.title.trim() ? result.title.trim() : result.url.trim();
        const url = result.url.trim();
        
        // If we're editing an existing link, replace it
        if (existingLink) {
            // Select the entire link element (not just contents)
            const linkRange = document.createRange();
            linkRange.selectNode(existingLink);
            selection.removeAllRanges();
            selection.addRange(linkRange);
            // Replace with new link
            document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>`);
        } else if (savedRange) {
            // Restore selection and replace selected text with link
            selection.removeAllRanges();
            selection.addRange(savedRange);
            document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>`);
        } else {
            // Insert new link
            document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>`);
        }
        
        focusEditorAndSync();
    };
    
    bindClickIfExists('linkBtn', insertLink);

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
            clearFormatting();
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

    const unlinkSelection = (editor) => {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0) return;

        const range = selection.getRangeAt(0);
        const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE
            ? range.startContainer
            : range.startContainer.parentElement;

        if (!startElement || !editor.contains(startElement)) return;

        const links = [];
        if (range.collapsed) {
            const link = startElement.closest('a');
            if (link && editor.contains(link)) links.push(link);
        } else {
            editor.querySelectorAll('a').forEach((link) => {
                try {
                    if (range.intersectsNode(link)) links.push(link);
                } catch {
                    // Ignore nodes that cannot be compared with the current range.
                }
            });
        }

        links.forEach((link) => {
            const parent = link.parentNode;
            if (!parent) return;

            while (link.firstChild) {
                parent.insertBefore(link.firstChild, link);
            }
            parent.removeChild(link);
        });
    };

    const CLEAR_FORMAT_BLOCK_SELECTOR = 'li, p, h1, h2, h3, h4, pre, blockquote';

    const rangeIntersectsNode = (range, node) => {
        try {
            return range.intersectsNode(node);
        } catch {
            return false;
        }
    };

    const isBlockTextFullySelected = (range, block) => {
        const blockText = document.createRange();
        blockText.selectNodeContents(block);

        if (block.contains(range.startContainer)) {
            const textBeforeSelection = blockText.cloneRange();
            try {
                textBeforeSelection.setEnd(range.startContainer, range.startOffset);
            } catch {
                return false;
            }
            if (textBeforeSelection.toString().length > 0) return false;
        }

        if (block.contains(range.endContainer)) {
            const textAfterSelection = blockText.cloneRange();
            try {
                textAfterSelection.setStart(range.endContainer, range.endOffset);
            } catch {
                return false;
            }
            if (textAfterSelection.toString().length > 0) return false;
        }

        return true;
    };

    const getSelectedTextWithinBlock = (range, block) => {
        const selectedText = document.createRange();
        selectedText.selectNodeContents(block);

        try {
            if (block.contains(range.startContainer)) {
                selectedText.setStart(range.startContainer, range.startOffset);
            }
            if (block.contains(range.endContainer)) {
                selectedText.setEnd(range.endContainer, range.endOffset);
            }
            return selectedText.toString();
        } catch {
            return '';
        }
    };

    const createPlainParagraph = (block) => {
        const content = block.cloneNode(true);
        content.querySelectorAll('.todo-checkbox').forEach((checkbox) => checkbox.remove());

        const paragraph = document.createElement('p');
        const text = (content.textContent || '').replace(/\u200B/g, '').trim();
        if (text) {
            paragraph.textContent = text;
        } else {
            paragraph.appendChild(document.createElement('br'));
        }
        return paragraph;
    };

    const splitListAroundSelectedItems = (list, selectedItems, replacements) => {
        const replacement = document.createDocumentFragment();
        let remainingList = null;

        Array.from(list.children).forEach((item) => {
            if (item.tagName !== 'LI') return;

            if (selectedItems.has(item)) {
                remainingList = null;
                const paragraph = createPlainParagraph(item);
                replacements.push(paragraph);
                replacement.appendChild(paragraph);
                return;
            }

            if (!remainingList) {
                remainingList = list.cloneNode(false);
                replacement.appendChild(remainingList);
            }
            remainingList.appendChild(item);
        });

        list.replaceWith(replacement);
    };

    const replaceFullySelectedBlocksWithPlainParagraphs = (editor) => {
        const selection = window.getSelection();
        if (!editor || !selection || selection.rangeCount === 0 || selection.isCollapsed) return false;

        const range = selection.getRangeAt(0);
        const blocks = Array.from(editor.querySelectorAll(CLEAR_FORMAT_BLOCK_SELECTOR))
            .filter((block) => rangeIntersectsNode(range, block))
            // Range.intersectsNode also returns true when a selection merely
            // touches the start of the following block.
            .filter((block) => getSelectedTextWithinBlock(range, block).length > 0)
            // Treat the outer item/block as the unit when it contains nested blocks.
            .filter((block) => !block.parentElement?.closest(CLEAR_FORMAT_BLOCK_SELECTOR));

        if (!blocks.length || !blocks.every((block) => isBlockTextFullySelected(range, block))) {
            return false;
        }

        const replacements = [];
        const selectedListItems = new Set(blocks.filter((block) => block.tagName === 'LI'));
        const selectedLists = new Set(
            Array.from(selectedListItems)
                .map((item) => item.parentElement)
                .filter((parent) => parent?.matches('ul, ol'))
        );

        selectedLists.forEach((list) => {
            splitListAroundSelectedItems(list, selectedListItems, replacements);
        });

        blocks.forEach((block) => {
            if (!block.isConnected || selectedLists.has(block.parentElement)) return;
            const paragraph = createPlainParagraph(block);
            replacements.push(paragraph);
            block.replaceWith(paragraph);
        });

        if (!replacements.length) return false;

        replacements.sort((left, right) => {
            if (left === right) return 0;
            return left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
        });

        const nextRange = document.createRange();
        nextRange.setStart(replacements[0], 0);
        const last = replacements[replacements.length - 1];
        nextRange.setEnd(last, last.childNodes.length);
        selection.removeAllRanges();
        selection.addRange(nextRange);
        return true;
    };

    const clearFormatting = () => {
        const editor = getEditorElement();
        runWithoutTodoNormalization(() => {
            clearTodoFormattingForSelection(editor);

            // A selection that covers complete blocks should become deterministic,
            // valid plain paragraphs instead of relying on deprecated execCommand
            // behavior for list and block structure.
            if (replaceFullySelectedBlocksWithPlainParagraphs(editor)) return;

            // removeFormat does not consistently remove anchor elements across
            // browsers, so explicitly unwrap links while preserving their text.
            unlinkSelection(editor);

            // Remove inline formatting such as bold, italic, underline, links, etc.
            try {
                document.execCommand('removeFormat', false, null);
            } catch {
                // ignore
            }

            // Toggle lists off before changing the block type. formatBlock can
            // otherwise remove the list wrapper and leave orphan <li> elements.
            try {
                if (document.queryCommandState('insertUnorderedList')) {
                    document.execCommand('insertUnorderedList', false, null);
                }
                if (document.queryCommandState('insertOrderedList')) {
                    document.execCommand('insertOrderedList', false, null);
                }
            } catch {
                // ignore
            }

            // Reset block type back to a normal paragraph (removes H1/H2/H3/pre wrappers)
            try {
                document.execCommand('formatBlock', false, 'p');
            } catch {
                // ignore
            }
        });

        normalizeTodoItems(editor);
        focusEditorAndSync();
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
    bindClickIfExists('clearFormatBtn', () => clearFormatting());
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
        clearFormatting();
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
        insertLink();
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
    
    const noteContent = document.getElementById('noteContent');

    // On mobile, turn a second typed space into the conventional full stop + space.
    // `beforeinput` also covers on-screen keyboards, unlike keydown alone.
    noteContent.addEventListener('beforeinput', (e) => {
        replaceMobileDoubleSpace(noteContent, e);
    });

    // Keyboard shortcuts
    noteContent.addEventListener('keydown', (e) => {
        // Only apply custom shortcuts in visual mode (not HTML source mode).
        if (typeof isHtmlMode === 'function' && isHtmlMode()) {
            return;
        }

        if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (getIndentTarget(document.getElementById('noteContent'))) {
                e.preventDefault();
                adjustBlockIndentation(e.shiftKey ? -1 : 1);
                return;
            }
        }

        // Shift+Enter inside lists: insert a line break within the current <li>.
        if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.metaKey) {
            const selection = window.getSelection();
            if (selection && selection.rangeCount > 0) {
                const range = selection.getRangeAt(0);
                const container = range.startContainer;
                const element = container.nodeType === Node.TEXT_NODE ? container.parentElement : container;
                const li = element && typeof element.closest === 'function' ? element.closest('li') : null;

                if (li) {
                    e.preventDefault();

                    let inserted = false;
                    try {
                        inserted = document.execCommand('insertLineBreak', false, null);
                    } catch {
                        inserted = false;
                    }

                    if (!inserted) {
                        const br = document.createElement('br');
                        // Replace any selected content with the line break
                        range.deleteContents();
                        range.insertNode(br);
                        // Move caret just after the <br> we inserted
                        range.setStartAfter(br);
                        range.collapse(true);
                        selection.removeAllRanges();
                        selection.addRange(range);
                    }

                    // Sync toolbar state and change tracking after the edit.
                    setTimeout(updateToolbarState, 0);
                    scheduleTrackChanges();
                    return;
                }
            }
        }

        // Plain Enter: inside <pre> insert newline; otherwise force new block to be <p> (browser often creates <div>).
        if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
            const selection = window.getSelection();
            const editor = document.getElementById('noteContent');
            if (selection && selection.rangeCount > 0 && editor) {
                const range = selection.getRangeAt(0);
                const container = range.startContainer;
                const element = container.nodeType === Node.TEXT_NODE ? container.parentElement : container;
                const insideLi = element && typeof element.closest === 'function' && element.closest('li');
                if (insideLi) {
                    // Let browser create new list item.
                    return;
                }
                const insidePre = element && typeof element.closest === 'function' && element.closest('pre');
                if (insidePre) {
                    e.preventDefault();
                    let inserted = false;
                    try {
                        inserted = document.execCommand('insertLineBreak', false, null);
                    } catch {
                        inserted = false;
                    }
                    if (!inserted) {
                        const br = document.createElement('br');
                        range.deleteContents();
                        range.insertNode(br);
                        range.setStartAfter(br);
                        range.collapse(true);
                        selection.removeAllRanges();
                        selection.addRange(range);
                    }
                    setTimeout(updateToolbarState, 0);
                    scheduleTrackChanges();
                    return;
                }
                e.preventDefault();
                try {
                    document.execCommand('insertParagraph', false, null);
                } catch {
                    return;
                }
                // If the new block is a div, replace it with p so we consistently use <p>.
                const block = getBlockElement(selection.anchorNode, editor);
                if (block && block !== editor && block.tagName === 'DIV') {
                    const p = document.createElement('p');
                    while (block.firstChild) {
                        p.appendChild(block.firstChild);
                    }
                    block.parentNode.replaceChild(p, block);
                }
                setTimeout(updateToolbarState, 0);
                scheduleTrackChanges();
                return;
            }
        }

        if (e.ctrlKey || e.metaKey) {
            if (e.key === 'b') {
                e.preventDefault();
                document.execCommand('bold', false, null);
                setTimeout(updateToolbarState, 0);
                scheduleTrackChanges();
            } else if (e.key === 'i') {
                e.preventDefault();
                document.execCommand('italic', false, null);
                setTimeout(updateToolbarState, 0);
                scheduleTrackChanges();
            } else if (e.key === 'u') {
                e.preventDefault();
                document.execCommand('underline', false, null);
                setTimeout(updateToolbarState, 0);
                scheduleTrackChanges();
            }
        }
    });

    // Paste: plain text by default; Shift+Paste = paste with formatting
    document.getElementById('noteContent').addEventListener('paste', async (e) => {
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
    document.getElementById('noteContent').addEventListener('input', () => {
        const editorEl = document.getElementById('noteContent');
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
    document.getElementById('noteContent').addEventListener('mouseup', () => {
        saveEditorSelection();
        updateToolbarState();
    });
    document.getElementById('noteContent').addEventListener('keyup', () => {
        saveEditorSelection();
        updateToolbarState();
    });
    document.getElementById('noteContent').addEventListener('focus', saveEditorSelection);
    
    // Handle Ctrl/Cmd+click on links to open them
    document.getElementById('noteContent').addEventListener('click', (e) => {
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
