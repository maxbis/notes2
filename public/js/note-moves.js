import state from './state.js';
import { loadGroups, groupPath, movedTitle, splitTitle } from './note-groups.js';
import { isMobileLayout } from './utils.js';
import { openListContextMenu } from './list-context-menu.js';
import { normalizePinnedFlag } from './note-summary.js';

const label = path => path.replace('.', ' → ');

function findNote(id) {
    return state.searchResults?.find(note => note.hash_id === id)
        || state.notes.find(note => note.hash_id === id);
}

export function initNoteMoves(rename, { deleteNote, togglePin, share, copyEditLink, exportPdf, exportMarkdown, history } = {}) {
    const list = document.getElementById('notesList');
    if (!list) return;
    const toast = document.createElement('div');
    toast.className = 'move-toast';
    toast.setAttribute('role', 'status');
    toast.hidden = true;
    document.body.append(toast);
    let timer;
    let busy = false;

    function notify(message, undo) {
        clearTimeout(timer);
        toast.replaceChildren(document.createTextNode(message));
        if (undo) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Undo';
            button.onclick = undo;
            toast.append(button);
        }
        toast.hidden = false;
        timer = setTimeout(() => { toast.hidden = true; }, 10000);
    }

    async function move(note, path, restore = null) {
        if (busy) return;
        busy = true;
        try {
            const result = await rename(note, current => {
                if (restore !== null) {
                    if (current !== note.title) throw new Error('Cannot undo because the title has changed.');
                    return restore;
                }
                if (groupPath(current).toLowerCase() === path.toLowerCase()) return current;
                return movedTitle(current, path);
            });
            if (!result) return;
            if (restore !== null) notify('Move undone');
            else notify('Moved to ' + label(path), () => move(result.updated, '', result.previous));
        } catch (error) {
            notify(error.message);
        } finally {
            busy = false;
        }
    }

    // Capture before the note row's click handler so moving never opens the note.
    list.addEventListener('click', event => {
        const button = event.target.closest('.note-move');
        if (!button) return;
        event.stopPropagation();
        const note = findNote(button.closest('.note-item').dataset.noteId);
        if (note && !busy) openMenu(note, move);
    }, true);

    list.addEventListener('contextmenu', event => {
        if (isMobileLayout() || !matchMedia('(pointer: fine)').matches) return;
        const row = event.target.closest('.note-item');
        const note = row && findNote(row.dataset.noteId);
        if (!note) return;
        event.preventDefault();
        const run = action => async () => {
            try {
                await action(note.hash_id);
            } catch (error) {
                alert(error.message || 'Could not complete the note action. Please try again.');
            }
        };
        openListContextMenu('note-context-menu', { x: event.clientX, y: event.clientY }, [
            { label: normalizePinnedFlag(note) ? 'Unpin' : 'Pin', action: run(togglePin), disabled: !togglePin },
            { label: 'Move to…', action: () => { if (!busy) openMenu(note, move); } },
            { separator: true },
            { label: 'Sharing…', action: run(share), disabled: !share },
            { label: 'Link', title: 'Copy editable link', action: run(copyEditLink), disabled: !copyEditLink },
            { separator: true },
            { label: 'Export PDF…', action: run(exportPdf), disabled: !exportPdf },
            { label: 'Export Markdown…', action: run(exportMarkdown), disabled: !exportMarkdown },
            { label: 'Version history…', action: run(history), disabled: !history },
            { separator: true },
            { label: 'Delete…', action: run(deleteNote), disabled: !deleteNote }
        ]);
    });

    enableDrag(list, move, () => busy);
}

async function openMenu(note, move) {
    const dialog = document.createElement('dialog');
    dialog.className = 'move-menu';
    dialog.setAttribute('aria-labelledby', 'move-heading');
    dialog.innerHTML = `
        <form method="dialog"><h2 id="move-heading">Move to…</h2>
            <button type="submit" aria-label="Close">×</button></form>
        <p></p>
        <input type="search" class="wp-input" placeholder="Find a group…" aria-label="Find a group" autofocus>
        <div class="move-options">Loading groups…</div>`;
    dialog.querySelector('p').textContent = splitTitle(note.title).title || 'Untitled';
    const options = dialog.querySelector('.move-options');
    const input = dialog.querySelector('input');
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.addEventListener('click', event => {
        if (event.target === dialog) {
            const rect = dialog.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right ||
                event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
        }
    });
    document.body.append(dialog);
    dialog.showModal();
    const current = groupPath(note.title).toLowerCase();
    let paths;
    try {
        paths = await loadGroups();
    } catch {
        options.textContent = 'Could not load groups. Close and try again.';
        return;
    }
    if (!dialog.open) return;
    if (!paths.some(path => path.toLowerCase() === 'other')) paths.push('Other');
    paths.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));

    function render() {
        const query = input.value.trim().toLowerCase();
        options.replaceChildren();
        for (const path of paths) {
            if (!path.toLowerCase().includes(query)) continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.disabled = path.toLowerCase() === current;
            button.textContent = label(path) + (button.disabled ? '  ·  Current' : '');
            button.onclick = () => {
                dialog.close();
                move(note, path);
            };
            options.append(button);
        }
        if (!options.children.length) options.textContent = 'No matching groups';
    }
    input.oninput = render;
    input.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) options.querySelector('button:enabled')?.click();
    };
    render();
}

function enableDrag(list, move, isBusy) {
    let source, target, expandTimer, scrollTimer, preview;
    let speed = 0;

    function clearTarget() {
        clearTimeout(expandTimer);
        target?.classList.remove('drop-target');
        target = null;
        speed = 0;
    }

    function finish() {
        clearTarget();
        clearInterval(scrollTimer);
        preview?.remove();
        list.querySelector('.drag-source')?.classList.remove('drag-source');
        source = null;
    }

    list.addEventListener('dragstart', event => {
        const row = event.target.closest('.note-item');
        if (!row?.draggable || isBusy() || state.listView !== 'groups') return event.preventDefault();
        source = findNote(row.dataset.noteId);
        if (!source) return event.preventDefault();
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-notes-id', source.hash_id);
        preview = document.createElement('div');
        preview.className = 'note-drag-preview';
        preview.textContent = splitTitle(source.title).title || 'Untitled';
        document.body.append(preview);
        event.dataTransfer.setDragImage(preview, 12, 12);
        row.classList.add('drag-source');
        scrollTimer = setInterval(() => { if (speed) list.scrollTop += speed; }, 20);
    });

    list.addEventListener('dragover', event => {
        if (!source) return;
        const group = event.target.closest('.note-group');
        if (group !== target) {
            clearTarget();
            target = group;
            if (group?.dataset.collapsed === 'true') {
                expandTimer = setTimeout(() => {
                    if (group.dataset.collapsed === 'true') group.querySelector('.note-group-header').click();
                }, 600);
            }
        }
        const rect = list.getBoundingClientRect();
        speed = event.clientY < rect.top + 36 ? -8 : event.clientY > rect.bottom - 36 ? 8 : 0;
        if (!group || group.dataset.group === groupPath(source.title).toLowerCase()) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        group.classList.add('drop-target');
    });
    list.addEventListener('dragleave', event => {
        if (!list.contains(event.relatedTarget)) clearTarget();
    });
    list.addEventListener('drop', event => {
        if (!source) return;
        event.preventDefault();
        const group = event.target.closest('.note-group');
        const note = source;
        finish();
        if (group && group.dataset.group !== groupPath(note.title).toLowerCase()) move(note, group.dataset.path);
    });
    // Pagination may replace the source row before the browser fires dragend.
    document.addEventListener('drop', finish);
    document.addEventListener('dragend', finish);
    document.addEventListener('pointerdown', () => { if (source) finish(); });
}
