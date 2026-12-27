// Toggle <small> wrapping for the current editor selection.
import {
    getEditorElement,
    getSmallTextElement,
    unwrapSmallTextInFragment,
    wrapSmallTextFragment
} from './toolbar-selection.js';

export function toggleSmallText(sync) {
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

    sync();
}
