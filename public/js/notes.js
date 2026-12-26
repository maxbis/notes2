import { splitTitle, noteInGroupPath } from './note-groups.js';
import { initNoteMoves } from './note-moves.js';
import { initGroupRename } from './note-rename.js';
// CRUD operations for notes
import state, { API_ENDPOINT, AUTO_SAVE_DELAY_MS } from './state.js';
import { readJsonResponse } from './api.js';
import { setPinned } from './pin-api.js';
import { setViewMode } from './view-mode.js';
import { setEditorHtml, setHtmlMode } from './editor.js';
import { escapeHtml, formatDate, isMobileLayout } from './utils.js';
import { updateUnsavedIndicator, updateLastSavedTime } from './indicators.js';
import { showDeleteConfirmDialog } from './modals.js';
import { getActiveTagFilters, refreshAvailableTags, setCurrentTags, setSavedTags } from './tags.js';
import { renderInspector } from './inspector.js';
import { noteToSummary, upsertNoteSummary } from './note-summary.js';
import { applySearchHighlights } from './search-highlights.js';
import { getNoteSharingStatus, SHARING_STATUS } from './sharing-state.js';

// Dependencies that will be injected
let saveNote = null;
let hideNotesSidebarForEditing = null;
let showModal = null;
const GROUP_STORAGE_KEY = 'notes2.folderState';
const LIST_VIEW_STORAGE_KEY = 'notes2.listView';

const FRESHNESS_CHECK_THROTTLE_MS = 5000;
const FRESHNESS_CHECK_INTERVAL_MS = 60000;
let pageObserver = null;
let pageLoading = false;
let pageFailed = false;
const SEARCH_DEBOUNCE_MS = 250;
// Must be block HTML: bare text in a contenteditable breaks Enter (insertParagraph); see editor.js EMPTY_EDITOR_HTML.
const DEFAULT_NEW_NOTE_CONTENT = '<p>empty note</p>';
let lastFreshnessCheck = 0;
let freshnessIntervalId = null;
let notesQueryTimerId = null;
let notesQueryController = null;
let notesQuerySequence = 0;
let noteSelectionController = null;
let noteSelectionSequence = 0;
const pendingMetadataUpdates = new Map();

export function getPendingMetadataUpdate(hashId) {
    return pendingMetadataUpdates.get(hashId);
}

function normalizePinnedFlag(note) {
    return Number(note?.is_pinned) === 1 ? 1 : 0;
}

function sortNotesByPinnedAndUpdated(notes) {
    return [...notes].sort((left, right) => {
        const pinnedDiff = normalizePinnedFlag(right) - normalizePinnedFlag(left);
        if (pinnedDiff !== 0) return pinnedDiff;
        return new Date(right.updated_at) - new Date(left.updated_at);
    });
}

export function updatePinButtons(note = null) {
    const isPinned = normalizePinnedFlag(note) === 1;
    const label = isPinned ? 'Unpin' : 'Pin';
    ['pinNoteBtn', 'pinNoteBtnMobile', 'pinNoteBtnInspector'].forEach((id) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.disabled = !note || pendingMetadataUpdates.has(note.hash_id);
        if (id === 'pinNoteBtnInspector') {
            const labelElement = btn.querySelector('.inspector-action-label');
            if (labelElement) {
                labelElement.textContent = label;
            } else {
                btn.textContent = label;
            }
            btn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
        } else {
            btn.textContent = label;
        }
        btn.setAttribute('aria-label', note ? `${label} this note` : 'No note selected');
        btn.setAttribute('title', note ? `${label} this note` : 'No note selected');
    });
}

function normalizeSummary(note) {
    return noteToSummary({
        ...note,
        tags: Array.isArray(note?.tags) ? note.tags : [],
        is_pinned: normalizePinnedFlag(note)
    });
}

function mergeSummaryIntoCollections(note) {
    upsertNoteSummary(state.notes, note);
    if (Array.isArray(state.searchResults)) {
        upsertNoteSummary(state.searchResults, note, false);
    }
}

function currentSearchTerm() {
    return (document.getElementById('searchInput')?.value || '').trim();
}

function hasServerFilters(searchTerm = currentSearchTerm()) {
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
        <div class="note-item ${state.selectedNoteHashId === note.hash_id ? 'active' : ''}"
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

function setEditorLoading(isLoading) {
    const title = document.getElementById('noteTitle');
    const editor = document.getElementById('noteContent');
    const htmlEditor = document.getElementById('noteContentHtml');
    const editorShell = editor?.closest('.editor-container') || editor?.parentElement;

    if (title) title.disabled = isLoading;
    if (editor) editor.setAttribute('contenteditable', isLoading ? 'false' : 'true');
    if (htmlEditor) htmlEditor.disabled = isLoading;
    if (editorShell) editorShell.setAttribute('aria-busy', isLoading ? 'true' : 'false');
}

async function fetchNotesMetadata({ searchTerm = '', tags = [], cursor, signal } = {}) {
    const params = new URLSearchParams({
        view: 'list',
        limit: isMobileLayout() ? '20' : '100'
    });
    if (cursor) params.set('cursor', cursor);
    if (searchTerm) params.set('q', searchTerm);
    tags.forEach(tag => params.append('tags[]', tag));

    const response = await fetch(`${API_ENDPOINT}?${params.toString()}`, { signal });
    const data = await readJsonResponse(response, 'fetchNotesMetadata');
    if (!response.ok || data?.error) {
        throw new Error(data?.error || `HTTP ${response.status}`);
    }

    return {
        notes: (Array.isArray(data?.notes) ? data.notes : []).map(normalizeSummary),
        publicDefaultHashId: data?.public_default_hash_id || null,
        nextCursor: data?.next_cursor || null
    };
}

function getRequestedNoteHashId() {
    try {
        return new URLSearchParams(window.location.search).get('note') || '';
    } catch {
        return '';
    }
}

function syncCurrentNoteToUrl(hashId) {
    try {
        const url = new URL(window.location.href);
        if (hashId) {
            url.searchParams.set('note', hashId);
        } else {
            url.searchParams.delete('note');
        }
        window.history.replaceState({}, '', url.toString());
    } catch {
        // Ignore history/url sync issues.
    }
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

function remapCollapsedGroups(fromPath, toPath) {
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

function loadListView() {
    try {
        const stored = localStorage.getItem(LIST_VIEW_STORAGE_KEY);
        if (stored === 'all' || stored === 'groups') return stored;
    } catch (error) {
        // Ignore
    }
    return 'groups';
}

function saveListView(view) {
    try {
        localStorage.setItem(LIST_VIEW_STORAGE_KEY, view);
    } catch (error) {
        // Ignore
    }
}

export function initNotes(deps) {
    saveNote = deps.saveNote;
    hideNotesSidebarForEditing = deps.hideNotesSidebarForEditing;
    showModal = deps.showModal;
    initNoteMoves(renameNote);
    initGroupRename({
        showModal: (...args) => showModal?.(...args),
        prepareRename: prepareGroupRename,
        finishRename: finishGroupRename
    });
}

async function prepareGroupRename(path) {
    const current = state.currentNote;
    if (!current || !noteInGroupPath(current.title, path)) return true;
    if (noteSelectionController || getPendingMetadataUpdate(current.hash_id)) {
        alert('Wait for the note to finish loading or saving.');
        return false;
    }
    if (state.hasUnsavedChanges || state.saveQueue.runnerPromise) {
        if (!await saveNote(false) || state.hasUnsavedChanges) {
            alert('Finish saving this note before renaming its group.');
            return false;
        }
    }
    return true;
}

async function finishGroupRename(fromPath, toPath, notes) {
    remapCollapsedGroups(fromPath, toPath);
    const currentId = state.currentNote?.hash_id;
    const currentAffected = currentId && (
        noteInGroupPath(state.currentNote.title, fromPath)
        || notes.some(note => note.hash_id === currentId)
    );
    for (const updated of notes) {
        const fields = {
            title: updated.title,
            version: Number(updated.version),
            ...(updated.updated_at ? { updated_at: updated.updated_at } : {})
        };
        for (const list of [state.notes, state.searchResults]) {
            const row = list?.find(item => item.hash_id === updated.hash_id);
            if (row) Object.assign(row, fields);
        }
    }
    if (hasServerFilters()) await refreshNotesView();
    else await loadNotes();
    if (currentAffected) await refreshCurrentNote();
}

function showStaleBanner() {
    const banner = document.getElementById('staleBanner');
    if (banner) banner.hidden = false;
}

function hideStaleBanner() {
    const banner = document.getElementById('staleBanner');
    if (banner) banner.hidden = true;
}

export async function checkFreshness() {
    const hashId = state.currentNote?.hash_id;
    if (!hashId || noteSelectionController || getPendingMetadataUpdate(hashId)) return;
    const selection = noteSelectionSequence;

    const now = Date.now();
    if (now - lastFreshnessCheck < FRESHNESS_CHECK_THROTTLE_MS) return;
    lastFreshnessCheck = now;

    try {
        const response = await fetch(
            `${API_ENDPOINT}?id=${encodeURIComponent(hashId)}&fields=version,updated_at`
        );
        const data = await readJsonResponse(response, 'checkFreshness');
        if (selection !== noteSelectionSequence || state.currentNote?.hash_id !== hashId
            || getPendingMetadataUpdate(hashId)) return;
        if (response.ok && data && !data.error && data.version != null) {
            const serverVersion = Number(data.version);
            const localVersion = state.originalVersion != null ? Number(state.originalVersion) : null;
            if (serverVersion > localVersion) {
                if (!state.hasUnsavedChanges) {
                    await refreshCurrentNote();
                } else {
                    showStaleBanner();
                }
            } else {
                hideStaleBanner();
            }
        }
    } catch (error) {
        console.error('Error checking freshness:', error);
    }
}

export function setupStaleBannerHandlers() {
    const banner = document.getElementById('staleBanner');
    if (!banner) return;

    const refreshBtn = banner.querySelector('.stale-banner-refresh');
    const dismissBtn = banner.querySelector('.stale-banner-dismiss');

    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            const hashId = state.currentNote?.hash_id;
            const confirmed = showModal
                ? await showModal(
                    'Discard changes?',
                    'Refreshing will replace your unsaved changes with the version from the server.',
                    'Refresh',
                    'Cancel'
                )
                : true;
            if (confirmed && state.currentNote?.hash_id === hashId) await refreshCurrentNote();
        });
    }

    if (dismissBtn) {
        dismissBtn.addEventListener('click', () => hideStaleBanner());
    }
}

export function startFreshnessInterval() {
    stopFreshnessInterval();
    freshnessIntervalId = setInterval(checkFreshness, FRESHNESS_CHECK_INTERVAL_MS);
}

export function stopFreshnessInterval() {
    if (freshnessIntervalId) {
        clearInterval(freshnessIntervalId);
        freshnessIntervalId = null;
    }
}

export async function loadNotes() {
    void refreshAvailableTags();
    try {
        const data = await fetchNotesMetadata();
        state.notes = data.notes;
        state.publicDefaultHashId = data.publicDefaultHashId;
        state.notesCursor = data.nextCursor;
        state.notes = sortNotesByPinnedAndUpdated(state.notes);
        updatePinButtons(state.currentNote);
        if (hasServerFilters()) {
            await refreshNotesView();
        } else {
            state.searchResults = null;
            state.searchCursor = null;
            renderNotesList();
        }
        if (state.notes.length > 0 && !state.currentNote) {
            const requestedHashId = getRequestedNoteHashId();
            await selectNote(requestedHashId || state.notes[0].hash_id);
        }
    } catch (error) {
        console.error('Error loading notes:', error);
        const notesList = document.getElementById('notesList');
        if (notesList) {
            notesList.innerHTML = '<div class="empty-state wp-empty"><p>Could not load notes</p></div>';
        }
    }
}

function resetPageRequest() {
    pageObserver?.disconnect();
    pageLoading = false;
    pageFailed = false;
    notesQueryController?.abort();
    notesQueryController = null;
    notesQuerySequence += 1;
}

function renderPageButton(list, filtered) {
    const cursor = filtered ? state.searchCursor : state.notesCursor;
    if (!cursor) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'notes-more btn-secondary wp-button wp-button--secondary';
    button.setAttribute('aria-live', 'polite');
    button.disabled = pageLoading;
    button.textContent = pageLoading ? 'Loading…' : pageFailed ? 'Could not load notes. Retry' : 'Load more notes';
    list.append(button);
    const load = () => {
        if (!pageLoading && list.contains(button)) loadNextPage(list, filtered, cursor, button);
    };
    button.addEventListener('click', load);
    if (!pageLoading && !pageFailed && window.IntersectionObserver) {
        pageObserver = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) load();
        }, { root: list, rootMargin: '0px 0px 160px' });
        pageObserver.observe(button);
    }
}

async function loadNextPage(list, filtered, cursor, button) {
    pageObserver?.disconnect();
    pageLoading = true;
    pageFailed = false;
    button.disabled = true;
    button.textContent = 'Loading…';
    const sequence = ++notesQuerySequence;
    notesQueryController = new AbortController();
    const searchTerm = currentSearchTerm();
    try {
        const data = await fetchNotesMetadata({
            searchTerm, tags: getActiveTagFilters(), cursor, signal: notesQueryController.signal
        });
        if (sequence !== notesQuerySequence) return;
        const notes = filtered ? state.searchResults : state.notes;
        // A deep link or a pin change may already have brought a later note into view.
        const seen = new Set(notes.map(note => note.hash_id));
        const added = data.notes.filter(note => !seen.has(note.hash_id));
        notes.push(...added);
        if (filtered) state.searchCursor = data.nextCursor;
        else state.notesCursor = data.nextCursor;
    } catch (error) {
        if (sequence !== notesQuerySequence) return;
        console.error('Error loading more notes:', error);
        pageFailed = true;
    }
    pageLoading = false;
    // New items in earlier groups can shift the visible rows down.
    const top = list.getBoundingClientRect().top;
    const anchor = state.listView === 'groups' && Array.from(list.querySelectorAll('.note-item, .note-group-header'))
        .find(row => row.getBoundingClientRect().bottom > top && row.getClientRects().length);
    const offset = anchor && anchor.getBoundingClientRect().top;
    renderNotesList(searchTerm);
    if (anchor) {
        const selector = anchor.dataset.noteId
            ? `[data-note-id="${CSS.escape(anchor.dataset.noteId)}"]`
            : `.note-group-header[data-group="${CSS.escape(anchor.dataset.group)}"]`;
        const row = list.querySelector(selector);
        if (row) list.scrollTop += row.getBoundingClientRect().top - offset;
    }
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

    pageObserver?.disconnect();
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
        renderPageButton(notesList, filteredView);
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
    renderPageButton(notesList, filteredView);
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

export function setupListViewTabs() {
    const stored = loadListView();
    if (stored === 'all' || stored === 'groups') {
        state.listView = stored;
    }

    const tabs = document.querySelectorAll('.list-view-tab');
    const searchInput = document.getElementById('searchInput');
    tabs.forEach(btn => {
        const view = btn.dataset.view;
        const isActive = state.listView === view;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        btn.addEventListener('click', () => {
            if (state.listView === view) return;
            state.listView = view;
            saveListView(view);
            tabs.forEach(b => {
                b.classList.toggle('active', b.dataset.view === view);
                b.setAttribute('aria-selected', b.dataset.view === view ? 'true' : 'false');
            });
            renderNotesList(searchInput ? searchInput.value : '');
        });
    });
}

export async function refreshNotesView() {
    resetPageRequest();
    const searchTerm = currentSearchTerm();
    const tags = getActiveTagFilters();
    state.searchTerm = searchTerm;

    if (!searchTerm && !tags.length) {
        state.searchResults = null;
        state.searchCursor = null;
        state.isNotesQueryLoading = false;
        renderNotesList('');
        return;
    }

    const requestSequence = notesQuerySequence;
    notesQueryController = new AbortController();
    state.isNotesQueryLoading = true;
    renderNotesList(searchTerm);

    try {
        const data = await fetchNotesMetadata({
            searchTerm,
            tags,
            signal: notesQueryController.signal
        });
        if (requestSequence !== notesQuerySequence) return;

        state.searchResults = sortNotesByPinnedAndUpdated(data.notes);
        state.searchCursor = data.nextCursor;
        state.isNotesQueryLoading = false;
        renderNotesList(searchTerm);
    } catch (error) {
        if (error?.name === 'AbortError' || requestSequence !== notesQuerySequence) return;
        state.searchResults = [];
        state.searchCursor = null;
        state.isNotesQueryLoading = false;
        console.error('Error searching notes:', error);
        const notesList = document.getElementById('notesList');
        if (notesList) {
            notesList.innerHTML = '<div class="empty-state wp-empty"><p>Could not search notes</p></div>';
        }
    }
}

export function filterNotes(e) {
    const searchTerm = e?.target?.value ?? currentSearchTerm();
    state.searchTerm = String(searchTerm).trim();
    applySearchHighlights(state.searchTerm);
    clearTimeout(notesQueryTimerId);
    resetPageRequest();

    if (!hasServerFilters(state.searchTerm)) {
        refreshNotesView();
        return;
    }

    state.isNotesQueryLoading = true;
    renderNotesList(state.searchTerm);
    notesQueryTimerId = setTimeout(() => {
        refreshNotesView();
    }, SEARCH_DEBOUNCE_MS);
}

export async function selectNote(hashId, { highlightTerm = '' } = {}) {
    const targetHashId = String(hashId || '');
    if (!targetHashId) return;

    const requestSequence = ++noteSelectionSequence;
    if (state.hasUnsavedChanges) {
        if (!await saveNote(false) || state.hasUnsavedChanges) return;
    }
    if (requestSequence !== noteSelectionSequence) return;

    if (noteSelectionController) noteSelectionController.abort();
    noteSelectionController = new AbortController();
    state.selectedNoteHashId = targetHashId;
    setEditorLoading(true);
    renderNotesList(currentSearchTerm());

    try {
        const pendingMetadata = getPendingMetadataUpdate(targetHashId);
        if (pendingMetadata) await pendingMetadata;
        if (requestSequence !== noteSelectionSequence) return;

        const response = await fetch(
            `${API_ENDPOINT}?id=${encodeURIComponent(targetHashId)}`,
            { signal: noteSelectionController.signal }
        );
        const note = await readJsonResponse(response, 'selectNote');
        if (!response.ok || note?.error) {
            throw new Error(note?.error || `HTTP ${response.status}`);
        }
        if (requestSequence !== noteSelectionSequence) return;

        const normalizedNote = {
            ...note,
            tags: Array.isArray(note.tags) ? note.tags : [],
            is_pinned: normalizePinnedFlag(note)
        };
        mergeSummaryIntoCollections(normalizedNote);
        state.notes = sortNotesByPinnedAndUpdated(state.notes);
        if (Array.isArray(state.searchResults)) {
            state.searchResults = sortNotesByPinnedAndUpdated(state.searchResults);
        }
        state.currentNote = normalizedNote;
        state.selectedNoteHashId = targetHashId;
        const title = normalizedNote.title || '';
        const content = normalizedNote.content || '';

        document.getElementById('noteTitle').value = title;
        setEditorHtml(content);
        applySearchHighlights(highlightTerm || currentSearchTerm(), { scrollToFirst: true });
        setCurrentTags(normalizedNote.tags || []);
        state.savedTitle = title;
        state.savedContent = content;
        setSavedTags(normalizedNote.tags || []);
        state.hasUnsavedChanges = false;
        clearTimeout(state.autoSaveTimer);
        hideStaleBanner();
        updateUnsavedIndicator();
        state.originalVersion = normalizedNote.version != null ? Number(normalizedNote.version) : null;
        updatePinButtons(normalizedNote);

        const updatedAt = new Date(normalizedNote.updated_at);
        document.getElementById('noteMeta').textContent =
            `Last updated: ${updatedAt.toLocaleString()}`;
        updateLastSavedTime(updatedAt);
        renderInspector();
        syncCurrentNoteToUrl(targetHashId);
        renderNotesList(currentSearchTerm());

        if (hideNotesSidebarForEditing) hideNotesSidebarForEditing();
    } catch (error) {
        if (error?.name === 'AbortError' || requestSequence !== noteSelectionSequence) return;
        console.error('Error loading note:', error);
        state.selectedNoteHashId = state.currentNote?.hash_id || null;
        renderNotesList(currentSearchTerm());

        if (!state.currentNote && state.notes[0]?.hash_id && state.notes[0].hash_id !== targetHashId) {
            await selectNote(state.notes[0].hash_id);
        } else {
            alert('Could not load this note. Please try again.');
        }
    } finally {
        if (requestSequence === noteSelectionSequence) {
            noteSelectionController = null;
            setEditorLoading(false);
        }
    }
}

export function openLastModifiedNote() {
    if (!state.notes.length) return;
    const mostRecent = state.notes.slice().sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))[0];
    if (mostRecent) selectNote(mostRecent.hash_id);
}

// Serialize title changes with pins, editor saves and selection of the same note.
async function renameNote(source, buildTitle) {
    const id = source.hash_id;
    const editing = state.currentNote?.hash_id === id;
    const busy = () => noteSelectionController || getPendingMetadataUpdate(id);
    if (busy()) throw new Error('Wait for the note to finish loading or saving.');
    if (editing && (state.hasUnsavedChanges || state.saveQueue.runnerPromise)) {
        if (!await saveNote(false) || state.hasUnsavedChanges || state.currentNote?.hash_id !== id || busy()) {
            throw new Error('Finish saving this note before moving it.');
        }
    }

    const known = state.notes.find(item => item.hash_id === id);
    const note = editing ? state.currentNote : (known?.version > source.version ? known : source);
    const previous = note.title || '';
    const title = buildTitle(previous);
    if (title === previous) return null;
    const version = Number(editing ? state.originalVersion : note.version);
    const pending = persistTitle(note, title, version);
    // Other operations wait for completion. Only the move UI reports a failure.
    pendingMetadataUpdates.set(id, pending.catch(() => {}));
    updatePinButtons(state.currentNote);
    try {
        const updated = await pending;
        return { previous, updated };
    } finally {
        pendingMetadataUpdates.delete(id);
        updatePinButtons(state.currentNote);
    }
}

async function persistTitle(note, title, version) {
    const id = note.hash_id;
    const response = await fetch(API_ENDPOINT, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ move_note: { hash_id: id, title, expected_version: version } })
    });
    const data = await readJsonResponse(response, 'moveNote');
    if (!response.ok) {
        if (response.status === 409 && state.currentNote?.hash_id === id) showStaleBanner();
        throw new Error(data.error || 'Could not move this note.');
    }
    if (data.hash_id !== id || data.title !== title || Number(data.version) !== version + 1) {
        throw new Error('Unexpected move response. Refresh to check the note.');
    }
    const fields = { title, version: version + 1, updated_at: data.updated_at };
    for (const list of [state.notes, state.searchResults]) {
        const row = list?.find(item => item.hash_id === id);
        if (row && row.version < fields.version) Object.assign(row, fields);
    }
    // A search result can be beyond the last unfiltered page. Its new timestamp
    // moves it ahead of that cursor, so include it before clearing the search.
    if (!state.notes.some(item => item.hash_id === id)) {
        upsertNoteSummary(state.notes, { ...note, ...fields });
    }
    state.notes = sortNotesByPinnedAndUpdated(state.notes);
    if (state.currentNote?.hash_id === id && state.originalVersion === version) {
        const input = document.getElementById('noteTitle');
        // Keep edits typed while the move request was in flight.
        if (input.value.trim() === state.savedTitle) input.value = title;
        Object.assign(state.currentNote, fields);
        state.savedTitle = title;
        state.originalVersion = fields.version;
        const date = new Date(fields.updated_at);
        document.getElementById('noteMeta').textContent = 'Last updated: ' + date.toLocaleString();
        if (!state.hasUnsavedChanges) updateLastSavedTime(date);
        renderInspector();
    }
    refreshNotesView();
    return { hash_id: id, ...fields };
}

export async function togglePinnedForCurrentNote() {
    const hashId = state.currentNote?.hash_id;
    const selection = noteSelectionSequence;
    if (!hashId || noteSelectionController || getPendingMetadataUpdate(hashId)) return;

    if (state.hasUnsavedChanges || state.saveQueue.runnerPromise) {
        if (!await saveNote(false) || state.hasUnsavedChanges) return;
        if (selection !== noteSelectionSequence || noteSelectionController || state.currentNote?.hash_id !== hashId
            || getPendingMetadataUpdate(hashId)) return;
    }

    const nextPinned = normalizePinnedFlag(state.currentNote) === 1 ? 0 : 1;
    const pending = updatePinnedNote(hashId, nextPinned);
    pendingMetadataUpdates.set(hashId, pending);
    updatePinButtons(state.currentNote);

    try {
        await pending;
    } finally {
        pendingMetadataUpdates.delete(hashId);
        if (state.currentNote?.hash_id === hashId) updatePinButtons(state.currentNote);
    }
}

async function updatePinnedNote(hashId, isPinned) {
    try {
        const updatedNote = await setPinned(hashId, isPinned);
        const version = Number(updatedNote?.version);
        if (updatedNote?.hash_id !== hashId || !Number.isInteger(version) || version < 1) {
            throw new Error('Invalid pin response');
        }

        const pinFields = { is_pinned: normalizePinnedFlag(updatedNote), updated_at: updatedNote.updated_at, version };
        for (const notes of [state.notes, state.searchResults]) {
            const summary = notes?.find(note => note.hash_id === hashId);
            if (summary && version > summary.version) Object.assign(summary, pinFields);
        }
        state.notes = sortNotesByPinnedAndUpdated(state.notes);
        if (Array.isArray(state.searchResults)) {
            state.searchResults = sortNotesByPinnedAndUpdated(state.searchResults);
        }

        if (state.currentNote?.hash_id === hashId && version > state.originalVersion) {
            state.currentNote.is_pinned = pinFields.is_pinned;
            // A version gap means the server also has edits that this editor has not loaded.
            if (state.originalVersion != null && version === state.originalVersion + 1) {
                Object.assign(state.currentNote, pinFields);
                state.originalVersion = version;
                const updatedAt = new Date(pinFields.updated_at);
                document.getElementById('noteMeta').textContent = `Last updated: ${updatedAt.toLocaleString()}`;
                if (!state.hasUnsavedChanges) updateLastSavedTime(updatedAt);
            } else {
                showStaleBanner();
            }
            renderInspector();
        }
        renderNotesList(currentSearchTerm());
    } catch (error) {
        console.error('Error toggling pin state:', error);
        alert('Error updating pin state. Please try again.');
    }
}

export async function createNewNote() {
    const requestSequence = ++noteSelectionSequence;
    if (noteSelectionController) noteSelectionController.abort();
    noteSelectionController = null;

    // Save current note if there are unsaved changes
    if (state.hasUnsavedChanges) {
        if (!await saveNote(false) || state.hasUnsavedChanges) return;
    }
    if (requestSequence !== noteSelectionSequence) return;

    setEditorLoading(false);
    state.currentNote = null;
    state.selectedNoteHashId = null;
    state.newNoteHashId = null;
    document.getElementById('noteTitle').value = '';
    setViewMode(false, { remember: false, focus: false });
    if (state.isHtmlMode) setHtmlMode(false);
    setEditorHtml(DEFAULT_NEW_NOTE_CONTENT);
    setCurrentTags([]);
    document.getElementById('noteMeta').textContent = '';
    document.getElementById('lastSaved').textContent = '';
    
    // Reset saved state
    state.savedTitle = '';
    state.savedContent = '';
    setSavedTags([]);
    state.hasUnsavedChanges = false;
    state.originalVersion = null;
    updatePinButtons(null);
    hideStaleBanner();
    clearTimeout(state.autoSaveTimer);
    syncCurrentNoteToUrl('');

    updateUnsavedIndicator();
    renderInspector();

    renderNotesList(document.getElementById('searchInput').value);
    const noteContent = document.getElementById('noteContent');
    if (noteContent) {
        noteContent.focus();
        const selection = window.getSelection();
        if (selection) {
            const range = document.createRange();
            range.selectNodeContents(noteContent);
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);
        }
    }
}

export async function deleteNote() {
    const isUnsavedDraft = !state.currentNote;
    const hadPendingAutoSave = state.hasUnsavedChanges && state.autoSaveTimer != null;
    clearTimeout(state.autoSaveTimer);
    state.autoSaveTimer = null;

    const resumeAutoSave = () => {
        if (!hadPendingAutoSave || !state.hasUnsavedChanges) return;
        state.autoSaveTimer = setTimeout(() => {
            if (state.hasUnsavedChanges) {
                saveNote(false);
            }
        }, AUTO_SAVE_DELAY_MS);
    };

    const confirmed = await showDeleteConfirmDialog(isUnsavedDraft);
    if (!confirmed) {
        resumeAutoSave();
        return;
    }

    // A save that was already in flight may have created the draft while the
    // confirmation dialog was open. Re-read currentNote before deciding
    // whether this is a local discard or a server-side delete.
    const noteToDelete = state.currentNote;
    if (!noteToDelete) {
        state.newNoteHashId = null;
        state.hasUnsavedChanges = false;
        state.savedTitle = '';
        state.savedContent = '';
        setSavedTags([]);
        setCurrentTags([]);
        state.originalVersion = null;
        updatePinButtons(null);
        document.getElementById('noteTitle').value = '';
        setEditorHtml('');
        document.getElementById('noteMeta').textContent = '';
        document.getElementById('lastSaved').textContent = '';
        syncCurrentNoteToUrl('');
        updateUnsavedIndicator();
        renderInspector();
        renderNotesList(document.getElementById('searchInput').value);

        const firstVisibleNote = hasServerFilters()
            ? state.searchResults?.[0]
            : state.notes[0];
        if (firstVisibleNote) {
            await selectNote(firstVisibleNote.hash_id);
        }
        return;
    }

    try {
        const response = await fetch(API_ENDPOINT, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                hash_id: noteToDelete.hash_id
            })
        });

        const result = await readJsonResponse(response, 'deleteNote');
        
        if (result.error) {
            alert('Error deleting note: ' + result.error);
            resumeAutoSave();
            return;
        }

        if (state.publicDefaultHashId === noteToDelete.hash_id) {
            state.publicDefaultHashId = result.public_default_hash_id ?? null;
        }

        resetPageRequest();
        // Remove from local array
        state.notes = state.notes.filter(n => n.hash_id !== noteToDelete.hash_id);
        if (Array.isArray(state.searchResults)) {
            state.searchResults = state.searchResults.filter(n => n.hash_id !== noteToDelete.hash_id);
        }
        state.currentNote = null;
        state.selectedNoteHashId = null;
        state.newNoteHashId = null;
        state.hasUnsavedChanges = false;
        clearTimeout(state.autoSaveTimer);
        state.autoSaveTimer = null;
        updatePinButtons(null);
        document.getElementById('noteTitle').value = '';
        setEditorHtml('');
        setCurrentTags([]);
        document.getElementById('noteMeta').textContent = '';
        document.getElementById('lastSaved').textContent = '';
        state.savedTitle = '';
        state.savedContent = '';
        setSavedTags([]);
        state.originalVersion = null;
        syncCurrentNoteToUrl('');
        updateUnsavedIndicator();
        renderInspector();
        
        if (noteToDelete.tags?.length) void refreshAvailableTags();
        if (hasServerFilters()) {
            await refreshNotesView();
        } else {
            renderNotesList(currentSearchTerm());
        }
        
        // Select first note if available
        const firstVisibleNote = hasServerFilters()
            ? state.searchResults?.[0]
            : state.notes[0];
        if (firstVisibleNote) {
            selectNote(firstVisibleNote.hash_id);
        }
    } catch (error) {
        console.error('Error deleting note:', error);
        alert('Error deleting note. Please try again.');
        resumeAutoSave();
    }
}

export async function refreshCurrentNote() {
    const hashId = state.currentNote?.hash_id;
    if (!hashId || noteSelectionController) return;
    const selection = noteSelectionSequence;
    const revision = state.editRevision;
    const version = state.originalVersion;
    
    try {
        const response = await fetch(`${API_ENDPOINT}?id=${encodeURIComponent(hashId)}`);
        const note = await readJsonResponse(response, 'refreshCurrentNote');
        if (selection !== noteSelectionSequence || state.currentNote?.hash_id !== hashId
            || revision !== state.editRevision || version !== state.originalVersion) return;
        
        if (response.ok && note?.hash_id === hashId && !note.error) {
            const normalizedNote = {
                ...note,
                tags: Array.isArray(note.tags) ? note.tags : [],
                is_pinned: normalizePinnedFlag(note)
            };
            mergeSummaryIntoCollections(normalizedNote);
            state.notes = sortNotesByPinnedAndUpdated(state.notes);
            if (Array.isArray(state.searchResults)) {
                state.searchResults = sortNotesByPinnedAndUpdated(state.searchResults);
            }
            
            // Reload the note
            state.currentNote = normalizedNote;
            state.selectedNoteHashId = normalizedNote.hash_id;
            updatePinButtons(normalizedNote);
            const title = normalizedNote.title || '';
            const content = normalizedNote.content || '';
            
            document.getElementById('noteTitle').value = title;
            setEditorHtml(content);
            setCurrentTags(normalizedNote.tags || []);
            
            state.savedTitle = title;
            state.savedContent = content;
            setSavedTags(normalizedNote.tags || []);
            state.hasUnsavedChanges = false;
            state.originalVersion = normalizedNote.version != null ? Number(normalizedNote.version) : null;
            hideStaleBanner();
            
            // Update unsaved indicator
            updateUnsavedIndicator();
            
            const updatedAt = new Date(normalizedNote.updated_at);
            document.getElementById('noteMeta').textContent = 
                `Last updated: ${updatedAt.toLocaleString()}`;
            updateLastSavedTime(updatedAt);
            renderInspector();
            
            void refreshAvailableTags();
            renderNotesList(document.getElementById('searchInput').value);
        }
    } catch (error) {
        console.error('Error refreshing note:', error);
    }
}
