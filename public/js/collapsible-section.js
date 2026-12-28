import { replaceEditorBlocks } from './editor-transaction.js';
import { isHtmlMode } from './state.js';

const headings = 'h1, h2, h3, h4, h5, h6';

// Replace only this heading. Replacing the complete note makes native undo
// select unrelated content and can duplicate non-editable blocks in WebKit.
export function setHeadingLevel(editor, heading, tag) {
    if (!editor?.contains(heading) || !heading.matches(headings)
        || !/^h[1-4]$/.test(tag) || isHtmlMode()
        || heading.tagName.toLowerCase() === tag) return false;
    const index = Array.from(editor.querySelectorAll(headings)).indexOf(heading);
    const replacement = document.createElement(tag);
    for (const attribute of heading.attributes) replacement.setAttribute(attribute.name, attribute.value);
    replacement.innerHTML = heading.innerHTML;
    return replaceEditorBlocks(editor, heading, heading, replacement.outerHTML, headings, index);
}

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
    const heading = editor.querySelectorAll(headings)[headingIndex];
    const scrollports = [];
    for (let node = editor; node && node !== document.scrollingElement; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (node === editor || /(auto|scroll|hidden)/.test(style.overflowY)) {
            scrollports.push({
                node,
                left: node.scrollLeft,
                offset: heading.getBoundingClientRect().top - node.getBoundingClientRect().top
            });
        }
    }
    const windowX = window.scrollX;
    const windowY = window.scrollY;
    // Native insertion can trim hidden trailing paragraphs. Insert visible
    // bodies, then restore each section's intended state before returning.
    const disclosures = Array.from(draft.querySelectorAll('details'));
    const openAttributes = disclosures.map(node => node.getAttribute('open'));
    for (const node of disclosures) node.open = true;
    const changed = replaceEditorBlocks(editor, editor.firstChild, editor.lastChild, draft.innerHTML, headings, headingIndex);
    if (!changed) return false;

    Array.from(editor.querySelectorAll('details')).forEach((node, index) => {
        const open = openAttributes[index];
        if (open == null) node.removeAttribute('open');
        else node.setAttribute('open', open);
    });
    const restoredHeading = editor.querySelectorAll(headings)[headingIndex];
    const restorePosition = () => {
        // Restore from the inner editor outward. Anchor to the heading rather
        // than a scroll percentage, since collapsed content changes the height.
        for (const { node, left, offset } of scrollports) {
            node.scrollTop += restoredHeading.getBoundingClientRect().top - node.getBoundingClientRect().top - offset;
            node.scrollLeft = left;
        }
        window.scrollTo(windowX, windowY);
    };
    editor.focus({ preventScroll: true });
    restorePosition();
    // Native selection changes can scroll again during rendering. Only restore
    // if this is still the same heading and the user has not moved the caret.
    requestAnimationFrame(() => {
        const selection = window.getSelection();
        if (editor.contains(restoredHeading) && document.activeElement === editor
            && restoredHeading.contains(selection?.anchorNode)) restorePosition();
    });
    return true;
}
