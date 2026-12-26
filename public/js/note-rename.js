import state from './state.js';
import { renameGroup } from './api.js';
import { isMobileLayout } from './utils.js';
import {
    groupSegmentName,
    renamedGroupPath,
    validGroupSegment
} from './note-groups.js';

function desktopRenameEnabled() {
    return state.listView === 'groups'
        && !isMobileLayout()
        && matchMedia('(pointer: fine)').matches;
}

function closeMenu(menu) {
    menu?.remove();
}

function openRenameMenu(header, path, point, onRename) {
    document.querySelector('.group-rename-menu')?.remove();
    const menu = document.createElement('div');
    menu.className = 'group-rename-menu';
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.textContent = 'Rename';
    item.onclick = () => {
        closeMenu(menu);
        onRename(path, header);
    };
    menu.append(item);
    document.body.append(menu);

    const left = Math.min(point.x, window.innerWidth - menu.offsetWidth - 8);
    const top = Math.min(point.y, window.innerHeight - menu.offsetHeight - 8);
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = Math.max(8, top) + 'px';
    item.focus();

    const dismiss = event => {
        if (event.type === 'keydown' && event.key !== 'Escape') return;
        if (event.type === 'pointerdown' && menu.contains(event.target)) return;
        closeMenu(menu);
        document.removeEventListener('pointerdown', dismiss, true);
        document.removeEventListener('keydown', dismiss, true);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', dismiss, true);
}

function askRename(path) {
    return new Promise(resolve => {
        const dialog = document.createElement('dialog');
        dialog.className = 'rename-menu wp-dialog wp-dialog--compact';
        dialog.setAttribute('aria-labelledby', 'rename-heading');
        const current = groupSegmentName(path);
        dialog.innerHTML = `
            <div class="wp-dialog__header">
                <h2 class="wp-dialog__title" id="rename-heading">Rename ${path.includes('.') ? 'subgroup' : 'group'}</h2>
                <button class="wp-icon-button wp-dialog__close rename-close" type="button" aria-label="Close dialog">&times;</button>
            </div>
            <div class="wp-dialog__body">
                <p class="rename-path"></p>
                <div class="wp-field">
                    <label class="wp-label" for="renameGroupName">New name</label>
                    <input id="renameGroupName" class="wp-input" maxlength="40" autocomplete="off">
                </div>
                <p class="rename-error wp-field-error" hidden></p>
            </div>
            <div class="wp-dialog__actions">
                <button type="button" class="wp-button wp-button--secondary rename-cancel">Cancel</button>
                <button type="button" class="wp-button wp-button--primary rename-confirm">Rename</button>
            </div>`;
        dialog.querySelector('.rename-path').textContent = path.replace('.', ' → ');
        const input = dialog.querySelector('#renameGroupName');
        const error = dialog.querySelector('.rename-error');
        input.value = current;
        let settled = false;
        const finish = value => {
            if (settled) return;
            settled = true;
            if (dialog.open) dialog.close();
            resolve(value);
        };
        const submit = () => {
            const name = input.value.trim();
            if (!validGroupSegment(name)) {
                error.hidden = false;
                error.textContent = 'Use a name without dots.';
                input.setAttribute('aria-invalid', 'true');
                input.focus();
                return;
            }
            input.removeAttribute('aria-invalid');
            finish(name);
        };
        dialog.querySelector('.rename-close').onclick = () => finish(null);
        dialog.querySelector('.rename-cancel').onclick = () => finish(null);
        dialog.querySelector('.rename-confirm').onclick = submit;
        dialog.addEventListener('cancel', event => {
            event.preventDefault();
            finish(null);
        });
        dialog.addEventListener('close', () => {
            dialog.remove();
            if (!settled) {
                settled = true;
                resolve(null);
            }
        }, { once: true });
        dialog.addEventListener('click', event => {
            if (event.target === dialog) {
                const bounds = dialog.getBoundingClientRect();
                if (event.clientX < bounds.left || event.clientX > bounds.right
                    || event.clientY < bounds.top || event.clientY > bounds.bottom) finish(null);
            }
        });
        input.addEventListener('input', () => {
            if (!error.hidden && validGroupSegment(input.value.trim())) {
                error.hidden = true;
                input.removeAttribute('aria-invalid');
            }
        });
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                submit();
            }
        });
        document.body.append(dialog);
        dialog.showModal();
        input.focus();
        input.select();
    });
}

export function initGroupRename({ showModal, prepareRename, finishRename }) {
    const list = document.getElementById('notesList');
    if (!list) return;
    let busy = false;

    list.addEventListener('contextmenu', event => {
        if (!desktopRenameEnabled()) return;
        const header = event.target.closest('.note-group-header');
        const group = header?.closest('.note-group');
        const path = group?.dataset.path || '';
        if (!header || !path || path.toLowerCase() === 'other') return;
        event.preventDefault();
        openRenameMenu(header, path, { x: event.clientX, y: event.clientY }, startRename);
    });

    async function startRename(path) {
        if (busy) return;
        const name = await askRename(path);
        if (!name) return;
        busy = true;
        try {
            if (!await prepareRename(path)) return;
            let result;
            try {
                result = await renameGroup(path, name, false);
            } catch (error) {
                if (error.status !== 409 || error.data?.error !== 'merge_required') throw error;
                const { data } = error;
                const destination = data.destination || renamedGroupPath(path, name);
                const count = Number(data.note_count) || 0;
                const existing = Number(data.destination_count) || 0;
                const confirmed = showModal
                    ? await showModal(
                        'Merge groups?',
                        `${destination} already exists. Merge ${count} note${count === 1 ? '' : 's'} into it? ${existing} note${existing === 1 ? '' : 's'} already use that name.`,
                        'Merge',
                        'Cancel'
                    )
                    : true;
                if (!confirmed) return;
                result = await renameGroup(path, name, true);
            }
            await finishRename(path, result.path || renamedGroupPath(path, name), result.notes || []);
        } catch (error) {
            alert(error.message);
        } finally {
            busy = false;
        }
    }
}
