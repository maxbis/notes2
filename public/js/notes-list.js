import { splitTitle } from './note-groups.js';
import state from './state.js';
import { escapeHtml, formatDate } from './utils.js';
import { getActiveTagFilters } from './tags.js';
import { normalizePinnedFlag, sortNotesByPinnedAndUpdated } from './note-summary.js';
import { getNoteSharingStatus, SHARING_STATUS } from './sharing-state.js';

const GROUP_STORAGE_KEY = 'notes2.folderState';

let notesListPager = {
    disconnect() {},
    renderPageButton() {}
};

export function bindNotesListPager(pager) {
    notesListPager = pager;
}

export function currentSearchTerm() {
    return (document.getElementById('searchInput')?.value || '').trim();
}

export function hasServerFilters(searchTerm = currentSearchTerm()) {
    return searchTerm !== '' || getActiveTagFilters().length > 0;
}

function noteSharingIndicatorHtml(note) {
    const status = getNoteSharingStatus(note, state.publicDefaultHashId);
    if (status === SHARING_STATUS.PRIVATE) return '';

    const isDefault = status === SHARING_STATUS.DEFAULT_PUBLISHED;
    const icon = isDefault
        ? `
            <path d="m3 11 9-8 9 8"></path>
            <path d="M5 10v10h14V10"></path>
            <path d="M9 20v-6h6v6"></path>
        `
        : `
            <circle cx="12" cy="12" r="9"></circle>
            <path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 18.5 12 21M12 3C9.5 5.5 8.2 8.5 8.2 12S9.5 18.5 12 21"></path>
        `;
    return `
        <span class="note-item-sharing ${isDefault ? 'note-item-sharing--default' : 'note-item-sharing--published'}"
              title="${escapeHtml(status.label)}"
              aria-label="Sharing status: ${escapeHtml(status.label)}">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                ${icon}
            </svg>
        </span>
    `;
}

function noteItemHtml(note, title) {
    return `
        <div class="note-item ${(state.pendingNoteHashId || state.selectedNoteHashId) === note.hash_id ? 'active' : ''}"
             draggable="${state.listView === 'groups' && matchMedia('(pointer: fine)').matches}"
             data-note-id="${escapeHtml(note.hash_id)}" onclick="window.selectNote('${note.hash_id}')">
            <span class="note-grip" aria-hidden="true">⠿</span>
            <div class="note-item-header">
                <div class="note-item-title">${normalizePinnedFlag(note) ? '<span class="note-item-pin" aria-hidden="true">📌</span>' : ''}${escapeHtml(title || 'Untitled')}</div>
                <div class="note-item-trailing">
                    ${noteSharingIndicatorHtml(note)}
                    <div class="note-item-date">${formatDate(note.updated_at)}</div>
                    <button class="note-move" type="button" title="Move to…" aria-label="Move ${escapeHtml(title || 'Untitled')} to…" aria-haspopup="dialog">•••</button>
                </div>
            </div>
            <div class="note-item-preview">${escapeHtml((note.preview || '').substring(0, 100))}</div>
        </div>
    `;
}

function loadGroupState() {
    try {
        const stored = localStorage.getItem(GROUP_STORAGE_KEY);
        const parsed = stored ? JSON.parse(stored) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return Object.create(null);
        }

        // Group names are case-insensitive. Normalizing persisted keys also
        // preserves collapsed state created before grouping was normalized.
        return Object.entries(parsed).reduce((groupState, [groupName, isCollapsed]) => {
            const groupKey = normalizeGroupKey(groupName);
            groupState[groupKey] = groupState[groupKey] === true || isCollapsed === true;
            return groupState;
        }, Object.create(null));
    } catch (error) {
        return Object.create(null);
    }
}

function normalizeGroupKey(groupName) {
    return String(groupName).toLowerCase();
}

function saveGroupState(groupState) {
    try {
        localStorage.setItem(GROUP_STORAGE_KEY, JSON.stringify(groupState));
    } catch (error) {
        // Ignore persistence errors (e.g. storage disabled)
    }
}

export function remapCollapsedGroups(fromPath, toPath) {
    const groupState = loadGroupState();
    const from = fromPath.toLowerCase();
    const to = toPath.toLowerCase();
    const next = Object.create(null);
    for (const [key, isCollapsed] of Object.entries(groupState)) {
        let nextKey = key;
        if (key === from) nextKey = to;
        else if (key.startsWith(from + '.')) nextKey = to + key.slice(from.length);
        next[nextKey] = next[nextKey] === true || isCollapsed === true;
    }
    saveGroupState(next);
}

function getGroup(groups, name, prefix = '') {
    const path = prefix + name;
    const key = normalizeGroupKey(path);
    if (!groups.has(key)) groups.set(key, { key, name, path, children: new Map(), items: [] });
    return groups.get(key);
}

export function renderNotesList(searchTerm = '') {
    const notesList = document.getElementById('notesList');
    if (!notesList) return;

    notesListPager.disconnect();
    const normalizedSearchTerm = (searchTerm || '').trim();
    const filteredView = hasServerFilters(normalizedSearchTerm);
    if (notesList) {
        notesList.classList.toggle('search-active', filteredView);
    }
    if (state.isNotesQueryLoading && filteredView) {
        notesList.innerHTML = '<div class="empty-state wp-empty"><p>Searching…</p></div>';
        return;
    }

    const filteredNotes = filteredView
        ? (Array.isArray(state.searchResults) ? state.searchResults : [])
        : state.notes;

    if (!filteredNotes.length && !(filteredView ? state.searchCursor : state.notesCursor)) {
        notesList.innerHTML = '<div class="empty-state wp-empty"><p>No notes found</p></div>';
        return;
    }

    if (state.listView === 'all') {
        const sorted = sortNotesByPinnedAndUpdated(filteredNotes);
        const itemsHtml = sorted.map(note => noteItemHtml(note, note.title || 'Untitled')).join('');
        notesList.innerHTML = `<div class="notes-list-flat">${itemsHtml}</div>`;
        notesListPager.renderPageButton(notesList, filteredView);
        return;
    }

    const groupState = loadGroupState();
    const groups = new Map();
    for (const note of filteredNotes) {
        const { parent, child, title } = splitTitle(note.title);
        let group = getGroup(groups, parent);
        if (child) group = getGroup(group.children, child, group.path + '.');
        group.items.push({ note, title });
    }

    function renderGroup({ key: groupKey, name: groupName, path, children, items }) {
        const isCollapsed = groupState[groupKey] === true;
        const itemsHtml = items
            .map(({ note, title }) => noteItemHtml(note, title))
            .join('');

        return `
            <div class="note-group" data-path="${escapeHtml(path)}" data-group="${escapeHtml(groupKey)}" data-collapsed="${isCollapsed ? 'true' : 'false'}">
                <button class="note-group-header" type="button" aria-expanded="${!isCollapsed}" data-group="${escapeHtml(groupKey)}">
                    <span class="note-group-caret" aria-hidden="true"></span>
                    <span class="note-group-title">${escapeHtml(groupName)}</span>
                </button>
                <div class="note-group-items" ${isCollapsed ? 'hidden' : ''}>
                    ${Array.from(children.values(), renderGroup).join('')}
                    ${itemsHtml}
                </div>
            </div>
        `;
    }

    notesList.innerHTML = Array.from(groups.values(), renderGroup).join('');
    notesListPager.renderPageButton(notesList, filteredView);
    notesList.querySelectorAll('.note-group-header').forEach(button => {
        button.addEventListener('click', () => {
            const groupName = button.dataset.group;
            const groupEl = button.closest('.note-group');
            const itemsEl = groupEl ? groupEl.querySelector('.note-group-items') : null;
            const isCollapsed = groupEl && groupEl.dataset.collapsed === 'true';
            const nextCollapsed = !isCollapsed;

            if (groupEl) {
                groupEl.dataset.collapsed = nextCollapsed ? 'true' : 'false';
            }
            button.setAttribute('aria-expanded', (!nextCollapsed).toString());
            if (itemsEl) {
                itemsEl.hidden = nextCollapsed;
            }

            if (groupName) {
                groupState[groupName] = nextCollapsed;
                saveGroupState(groupState);
            }
        });
    });
}
