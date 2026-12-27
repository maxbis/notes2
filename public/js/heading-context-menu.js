import { isMobileLayout } from './utils.js';
import { isHtmlMode } from './state.js';
import { openListContextMenu } from './list-context-menu.js';
import { getSectionHeading, getSummarySection, setHeadingLevel, toggleSectionCollapsible } from './collapsible-section.js';
import { focusWithoutScroll } from './toolbar-selection.js';

export function setupHeadingContextMenu(editor, sync) {
    editor.addEventListener('contextmenu', event => {
        if (isMobileLayout() || !matchMedia('(pointer: fine)').matches
            || isHtmlMode() || editor.hidden || !editor.isContentEditable) return;
        const heading = event.target.closest('h1, h2, h3, h4, h5, h6');
        if (!heading || heading.closest('th') || !editor.contains(heading) || !heading.isContentEditable) return;
        event.preventDefault();

        const selectHeading = () => {
            // A note switch or editor mode change may happen while the menu is open.
            if (!editor.contains(heading) || editor.hidden || !editor.isContentEditable || isHtmlMode()) return false;
            focusWithoutScroll(editor);
            const range = document.createRange();
            range.selectNodeContents(heading);
            range.collapse(false);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            return true;
        };
        selectHeading();
        const isSummary = Boolean(getSummarySection(editor));
        const canToggle = isSummary || Boolean(getSectionHeading(editor));
        const run = action => () => {
            if (selectHeading() && action()) sync();
        };
        openListContextMenu('heading-context-menu', { x: event.clientX, y: event.clientY }, [
            ...['h1', 'h2', 'h3', 'h4'].map(tag => ({
                label: tag.toUpperCase(),
                checked: heading.tagName.toLowerCase() === tag,
                action: run(() => setHeadingLevel(editor, heading, tag))
            })),
            { separator: true },
            {
                label: isSummary ? 'Remove collapsible section' : 'Make section collapsible',
                disabled: !canToggle,
                action: run(() => toggleSectionCollapsible(editor))
            }
        ]);
    });
}
