import { isHtmlMode } from './state.js';

const headings = 'h1, h2, h3, h4, h5, h6';
const editAnchors = new WeakMap();

function noteEndContainer(editor, heading) {
    let container = heading.parentElement;
    for (let ancestor = container; ancestor !== editor; ancestor = ancestor.parentElement) {
        for (let sibling = ancestor.nextSibling; sibling; sibling = sibling.nextSibling) {
            if (sibling.nodeType === Node.ELEMENT_NODE || sibling.textContent.trim()) {
                container = ancestor.parentElement;
                break;
            }
        }
    }
    return container;
}

export function getSummarySection(editor) {
    const selection = window.getSelection();
    if (!editor || isHtmlMode() || !selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const element = range.startContainer.nodeType === Node.ELEMENT_NODE
        ? range.startContainer : range.startContainer.parentElement;
    const summary = element?.closest('summary');
    const section = summary?.parentElement;
    return section?.matches('details') && editor.contains(section)
        && summary.contains(range.endContainer) && summary.querySelector(headings)
        ? section : null;
}

export function toggleSectionCollapsible(editor) {
    const section = getSummarySection(editor);
    if (!section) return makeSectionCollapsible(editor);

    const draft = editor.cloneNode(true);
    const index = Array.from(editor.querySelectorAll('details')).indexOf(section);
    const draftSection = draft.querySelectorAll('details')[index];
    const summary = Array.from(draftSection.children).find(node => node.matches('summary'));
    const heading = summary.querySelector(headings);
    summary.replaceWith(...summary.childNodes);
    draftSection.replaceWith(...draftSection.childNodes);
    return replaceEditorDraft(editor, draft, Array.from(draft.querySelectorAll(headings)).indexOf(heading));
}

export function getSectionHeading(editor) {
    const selection = window.getSelection();
    if (!editor || isHtmlMode() || !selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const element = range.startContainer.nodeType === Node.ELEMENT_NODE
        ? range.startContainer : range.startContainer.parentElement;
    const heading = element?.closest(headings);
    if (!heading || !editor.contains(heading) || !heading.contains(range.endContainer)
        || heading.closest('details, summary, li, table')) return null;
    return heading;
}

export function makeSectionCollapsible(editor) {
    const heading = getSectionHeading(editor);
    if (!heading) return false;

    const level = Number(heading.tagName.slice(1));
    const following = Array.from(editor.querySelectorAll(headings)).find(candidate =>
        !candidate.closest('details')
        && (heading.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING)
        && Number(candidate.tagName.slice(1)) <= level);
    const range = document.createRange();
    range.setStartBefore(heading);
    if (following) range.setEndBefore(following);
    else {
        const end = noteEndContainer(editor, heading);
        range.setEnd(end, end.childNodes.length);
    }

    const content = range.cloneContents();
    const summaryHeading = content.querySelector(headings);
    summaryHeading.remove();
    const details = document.createElement('details');
    details.open = true;
    const summary = document.createElement('summary');
    summary.append(summaryHeading);
    details.append(summary, content);
    const draft = editor.cloneNode(true);
    const headingIndex = Array.from(editor.querySelectorAll(headings)).indexOf(heading);
    const draftHeadings = draft.querySelectorAll(headings);
    const draftRange = document.createRange();
    draftRange.setStartBefore(draftHeadings[headingIndex]);
    if (following) {
        const endIndex = Array.from(editor.querySelectorAll(headings)).indexOf(following);
        draftRange.setEndBefore(draftHeadings[endIndex]);
    } else {
        const end = noteEndContainer(draft, draftHeadings[headingIndex]);
        draftRange.setEnd(end, end.childNodes.length);
    }
    draftRange.deleteContents();
    draftRange.insertNode(details);
    return replaceEditorDraft(editor, draft, headingIndex);
}

function replaceEditorDraft(editor, draft, headingIndex) {
    // Hidden disclosure bodies must participate in native deletion as well.
    // Restore these original nodes' states for undo after replacement detaches them.
    const disclosures = Array.from(editor.querySelectorAll('details'), node => [node, node.getAttribute('open'), node.getAttribute('contenteditable')]);
    for (const [node] of disclosures) {
        node.open = true;
        node.setAttribute('contenteditable', 'false');
    }
    editor.getBoundingClientRect();
    // Start the replacement in ordinary editable text. A range beginning in a
    // summary inherits the browser's native disclosure editing restrictions.
    const anchor = document.createElement('span');
    anchor.textContent = '\u200B';
    const endAnchor = anchor.cloneNode(true);
    editor.prepend(anchor);
    editor.append(endAnchor);
    if (!editAnchors.has(editor)) {
        const anchors = new Set();
        editAnchors.set(editor, anchors);
        editor.addEventListener('input', () => {
            for (const reference of anchors) {
                const node = reference.deref();
                if (!node) anchors.delete(reference);
                else if (editor.contains(node)) node.remove();
            }
        });
    }
    editAnchors.get(editor).add(new WeakRef(anchor));
    editAnchors.get(editor).add(new WeakRef(endAnchor));
    // Insert the actual top-level blocks atomically, rather than wrapping the
    // entire note in a transport div that would accumulate on each toggle.
    const marker = `section-${crypto.randomUUID()}`;
    const blocks = Array.from(draft.children, (node, index) => {
        const attributes = [node.getAttribute('contenteditable'), node.getAttribute('data-section-edit-block')];
        node.setAttribute('contenteditable', 'false');
        node.setAttribute('data-section-edit-block', `${marker}-${index}`);
        return attributes;
    });
    const selection = window.getSelection();
    const replacement = document.createRange();
    replacement.selectNodeContents(editor);
    replacement.setStart(anchor.firstChild, 0);
    replacement.setEnd(endAnchor.firstChild, endAnchor.firstChild.length);
    selection.removeAllRanges();
    selection.addRange(replacement);
    try {
        document.execCommand('insertHTML', false, draft.innerHTML);
    } finally {
        for (const [node, open, editable] of disclosures) {
            if (open === null) node.removeAttribute('open');
            else node.setAttribute('open', open);
            if (editable === null) node.removeAttribute('contenteditable');
            else node.setAttribute('contenteditable', editable);
        }
    }
    const inserted = Array.from(editor.querySelectorAll('[data-section-edit-block]'))
        .filter(node => node.getAttribute('data-section-edit-block').startsWith(`${marker}-`));
    if (!inserted.length) {
        anchor.remove();
        endAnchor.remove();
        return false;
    }
    anchor.remove();
    endAnchor.remove();
    for (const node of inserted) {
        const index = Number(node.getAttribute('data-section-edit-block').slice(marker.length + 1));
        const [editable, previousMarker] = blocks[index];
        if (editable === null) node.removeAttribute('contenteditable');
        else node.setAttribute('contenteditable', editable);
        if (previousMarker === null) node.removeAttribute('data-section-edit-block');
        else node.setAttribute('data-section-edit-block', previousMarker);
    }
    const heading = editor.querySelectorAll(headings)[headingIndex];
    if (heading) {
        const caret = document.createRange();
        caret.selectNodeContents(heading);
        caret.collapse(false);
        selection.removeAllRanges();
        selection.addRange(caret);
    }
    return true;
}
