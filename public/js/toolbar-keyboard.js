// Editor keyboard handling for indent, Enter, and inline format shortcuts.
import { isHtmlMode } from './state.js';
import {
    getBlockElement,
    getEditorElement,
    getIndentTarget,
    updateToolbarState
} from './toolbar-selection.js';

export function setupToolbarKeyboard({ adjustBlockIndentation, scheduleTrackChanges }) {
    const noteContent = getEditorElement();
    if (!noteContent) return;

    noteContent.addEventListener('keydown', (e) => {
        // Only apply custom shortcuts in visual mode (not HTML source mode).
        if (typeof isHtmlMode === 'function' && isHtmlMode()) {
            return;
        }

        if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (getIndentTarget(getEditorElement())) {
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
            const editor = getEditorElement();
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
}
