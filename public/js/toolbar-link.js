// Insert or edit a link at the current editor selection.
import { escapeHtml } from './utils.js';
import { getShowLinkDialog } from './toolbar-selection.js';

export async function insertLink(sync) {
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

    sync();
}
