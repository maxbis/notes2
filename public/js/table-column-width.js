import { isMobileLayout } from './utils.js';
import { isHtmlMode } from './state.js';
import { openListContextMenu } from './list-context-menu.js';
import { replaceEditorBlocks } from './editor-transaction.js';
import { focusWithoutScroll } from './toolbar-selection.js';
import { normalizeColumnWidth } from './table-width-values.js';

export function getTableColumns(table) {
    if (!table) return null;
    const rows = Array.from(table.rows);
    const count = rows[0]?.cells.length || 0;
    const groups = Array.from(table.children).filter(node => node.matches('colgroup'));
    const columns = groups.flatMap(group => Array.from(group.children));
    if (!count || rows.some(row => row.cells.length !== count
        || Array.from(row.cells).some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1))
        || groups.some(group => group.span !== 1)
        || columns.some(col => !col.matches('col') || col.span !== 1)
        || (columns.length && columns.length !== count)) return null;
    return Array.from({ length: count }, (_, index) => normalizeColumnWidth(columns[index]?.getAttribute('width')));
}

export function columnWidthError(table, index, width) {
    const columns = getTableColumns(table);
    if (!columns || index < 0 || index >= columns.length) return 'Use a table with equal-length rows and no merged cells.';
    if (width !== null && normalizeColumnWidth(width) === null) return 'Enter a percentage greater than 0 and up to 100, with at most two decimal places.';
    columns[index] = width;
    const total = columns.reduce((sum, value) => sum + (value ? Math.round(parseFloat(value) * 100) : 0), 0);
    if (columns.some(value => value === null)) {
        if (total >= 10000) return 'Leave some space for the automatic columns. Custom widths must total less than 100%.';
    } else if (total !== 10000) {
        return 'When every column has a custom width, the total must be 100%. Leave a column automatic to share the remaining space.';
    }
    return '';
}

export function setTableColumnWidth(editor, cell, width) {
    let table = cell.closest('table');
    if (!table || !editor.contains(cell) || !editor.isContentEditable || !cell.isContentEditable || editor.hidden || isHtmlMode()) return false;
    const index = cell.cellIndex;
    if (columnWidthError(table, index, width)) return false;
    const columns = getTableColumns(table);
    if (columns[index] === width) return false;
    const caretIndex = Array.from(editor.querySelectorAll('th, td')).indexOf(cell);
    focusWithoutScroll(editor);
    // Finish the preceding typing group before replacing a whole table. Safari
    // otherwise can merge that typing with the scripted table replacement.
    if (document.queryCommandEnabled('undo')) {
        document.execCommand('undo');
        document.execCommand('redo');
        cell = editor.querySelectorAll('th, td')[caretIndex];
        table = cell?.closest('table');
        if (!table || !getTableColumns(table)) return false;
    }
    columns[index] = width;
    const draft = table.cloneNode(true);
    for (const group of Array.from(draft.children).filter(node => node.matches('colgroup'))) group.remove();
    if (columns.some(Boolean)) {
        const group = document.createElement('colgroup');
        for (const value of columns) {
            const col = document.createElement('col');
            if (value) col.setAttribute('width', value);
            group.append(col);
        }
        const caption = Array.from(draft.children).find(node => node.matches('caption'));
        if (caption) caption.after(group);
        else draft.prepend(group);
    }
    return replaceEditorBlocks(editor, table, table, draft.outerHTML, 'th, td', caretIndex);
}

function showColumnWidthDialog(editor, cell, apply) {
    const table = cell.closest('table');
    const dialog = document.createElement('dialog');
    dialog.className = 'wp-dialog wp-dialog--compact rename-menu column-width-dialog';
    dialog.setAttribute('aria-labelledby', 'columnWidthTitle');
    dialog.innerHTML = `
        <form novalidate>
            <div class="wp-dialog__header"><h2 id="columnWidthTitle" class="wp-dialog__title">Set column width</h2></div>
            <div class="wp-dialog__body">
                <div class="wp-field"><label class="wp-label" for="columnWidthPercent">Width (%)</label>
                    <input id="columnWidthPercent" class="wp-input" type="number" min="0.01" max="100" step="0.01" required autofocus aria-describedby="columnWidthHint columnWidthError"></div>
                <p id="columnWidthHint">Automatic columns share the remaining space.</p>
                <p id="columnWidthError" class="wp-field-error" role="alert" hidden></p>
            </div>
            <div class="wp-dialog__actions">
                <button type="button" class="wp-button wp-button--secondary column-width-cancel">Cancel</button>
                <button type="submit" class="wp-button wp-button--primary">Apply</button>
            </div>
        </form>`;
    const input = dialog.querySelector('input');
    const current = getTableColumns(table)[cell.cellIndex];
    input.value = current ? current.slice(0, -1) : '';
    const finish = () => {
        dialog.close();
        dialog.remove();
        if (editor.contains(cell) && !editor.hidden) focusWithoutScroll(editor);
    };
    dialog.querySelector('.column-width-cancel').onclick = finish;
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(); });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.querySelector('form').onsubmit = event => {
        event.preventDefault();
        const width = normalizeColumnWidth(`${input.value}%`);
        let error = width ? columnWidthError(table, cell.cellIndex, width)
            : 'Enter a percentage greater than 0 and up to 100, with at most two decimal places.';
        // A modal makes the editor inert, so WebKit reports isContentEditable
        // as false until it closes. Check the authored editing state here.
        if (!editor.contains(cell) || editor.hidden || isHtmlMode()
            || editor.getAttribute('contenteditable') !== 'true' || cell.closest('[contenteditable="false"]')) {
            error = 'This table is no longer being edited. Close this dialog and try again.';
        }
        if (error) {
            const message = dialog.querySelector('#columnWidthError');
            message.textContent = error;
            message.hidden = false;
            input.setAttribute('aria-invalid', 'true');
            input.focus();
            return;
        }
        finish();
        apply(width);
    };
    document.body.append(dialog);
    dialog.showModal();
    input.select();
}

export function setupTableColumnContextMenu(editor, sync) {
    editor.addEventListener('contextmenu', event => {
        if (isMobileLayout() || !matchMedia('(pointer: fine)').matches || isHtmlMode()
            || editor.hidden || !editor.isContentEditable) return;
        const cell = event.target.closest('th, td');
        if (!cell?.matches('th') || !editor.contains(cell) || !cell.isContentEditable) return;
        const table = cell.closest('table');
        const columns = getTableColumns(table);
        event.preventDefault();
        const apply = width => {
            if (setTableColumnWidth(editor, cell, width)) sync();
        };
        openListContextMenu('table-column-context-menu', { x: event.clientX, y: event.clientY }, [
            { label: 'Set column width…', disabled: !columns,
                title: columns ? 'Set the width of this entire column' : 'Available for tables without merged cells and with equal-length rows',
                action: () => {
                    if (editor.contains(cell) && !editor.hidden && cell.isContentEditable && !isHtmlMode() && getTableColumns(table)) showColumnWidthDialog(editor, cell, apply);
                } },
            { label: 'Automatic width', disabled: !columns || !columns[cell.cellIndex], action: () => apply(null) }
        ]);
    });
}
