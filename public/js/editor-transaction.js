// Native block replacements shared by heading, disclosure, and table actions.
import state from './state.js';

const editTransactions = new WeakMap();
const MAX_CARET_TARGETS = 256;

function placeTargetCaret(editor, targetSelector, targetIndex) {
    const target = editor.querySelectorAll(targetSelector)[targetIndex];
    placeCaretInTarget(target);
}

function placeCaretInTarget(target) {
    if (!target) return;
    const caret = document.createRange();
    caret.selectNodeContents(target);
    caret.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(caret);
}

function rememberTarget(transaction, target) {
    if (!target) return;
    if (transaction.targets.has(target)) return;
    // WebKit can collect a detached node's JS wrapper even while native undo
    // retains the DOM node. Keep a bounded set of wrappers until note navigation.
    transaction.targets.set(target, true);
    if (transaction.targets.size > MAX_CARET_TARGETS) transaction.targets.delete(transaction.targets.keys().next().value);
}

function refreshNote(transaction) {
    if (transaction.epoch === state.activeNoteEpoch) return;
    transaction.targets.clear();
    transaction.epoch = state.activeNoteEpoch;
}

function getEditTransaction(editor, targetSelector) {
    if (!editTransactions.has(editor)) editTransactions.set(editor, new Map());
    const transactions = editTransactions.get(editor);
    if (transactions.has(targetSelector)) {
        const transaction = transactions.get(targetSelector);
        refreshNote(transaction);
        return transaction;
    }
    const prefix = `edit-${crypto.randomUUID()}`;
    const transaction = { prefix, targets: new Map(), epoch: state.activeNoteEpoch };
    transactions.set(targetSelector, transaction);
    // WebKit can recreate nodes during undo, so identify anchors by an
    // operation attribute rather than by their original JavaScript identity.
    // Capture runs before the toolbar and autosave inspect restored content.
    editor.addEventListener('input', event => {
        refreshNote(transaction);
        const history = event.inputType === 'historyUndo' || event.inputType === 'historyRedo';
        let restoredTarget;
        // After the history boundary is sealed, native undo may restore the
        // target without restoring its anchors. Track node transitions so we
        // can still place the caret without moving it during ordinary typing.
        for (const [target, wasConnected] of transaction.targets) {
            const connected = editor.contains(target);
            if (history && connected && !wasConnected) restoredTarget = target;
            transaction.targets.set(target, connected);
        }
        const anchors = Array.from(editor.querySelectorAll(`span[data-note-edit-anchor^="${prefix}:"]`));
        if (anchors.length) {
            const targetIndex = Number(anchors[0].getAttribute('data-note-edit-anchor').split(':')[1]);
            for (const anchor of anchors) anchor.remove();
            restoredTarget = editor.querySelectorAll(targetSelector)[targetIndex];
            rememberTarget(transaction, restoredTarget);
        }
        if (history) placeCaretInTarget(restoredTarget);
    }, true);
    return transaction;
}

export function replaceEditorBlocks(editor, first, last, html, targetSelector, targetIndex) {
    // Ordinary editable text on both sides gives the native insertion command
    // neutral boundaries, including inside summaries and around closed details.
    // Do not insert contenteditable=false blocks: WebKit's undo can restore
    // locked copies instead of removing the inserted blocks.
    const transaction = getEditTransaction(editor, targetSelector);
    const { prefix } = transaction;
    rememberTarget(transaction, editor.querySelectorAll(targetSelector)[targetIndex]);
    const start = document.createElement('span');
    const end = document.createElement('span');
    start.setAttribute('data-note-edit-anchor', `${prefix}:${targetIndex}:start`);
    end.setAttribute('data-note-edit-anchor', `${prefix}:${targetIndex}:end`);
    start.textContent = end.textContent = '\u200B';
    first.before(start);
    last.after(end);
    const selection = window.getSelection();
    const range = document.createRange();
    range.setStart(start.firstChild, 0);
    range.setEnd(end.firstChild, end.firstChild.length);
    selection.removeAllRanges();
    selection.addRange(range);
    let changed;
    try {
        changed = document.execCommand('insertHTML', false, html);
    } finally {
        start.remove();
        end.remove();
    }
    if (changed) {
        rememberTarget(transaction, editor.querySelectorAll(targetSelector)[targetIndex]);
        // Seal the insertion as one native history item. WebKit otherwise can
        // merge successive script-driven replacements into a single undo.
        // This round-trip is synchronous; autosave's debounce sees final HTML.
        document.execCommand('undo');
        document.execCommand('redo');
        placeTargetCaret(editor, targetSelector, targetIndex);
    }
    return changed;
}
