import state, { applyNotesList, applyNotesPage, beginSearch, resetSearchState } from './state.js';
import { listNotes } from './api.js';
import { isMobileLayout } from './utils.js';
import { getActiveTagFilters, refreshAvailableTags } from './tags.js';
import { noteToSummary } from './note-summary.js';
import { applySearchHighlights } from './search-highlights.js';
import {
    bindNotesListPager, currentSearchTerm, hasServerFilters, renderNotesList
} from './notes-list.js';

const LIST_VIEW_STORAGE_KEY = 'notes2.listView';
const SEARCH_DEBOUNCE_MS = 250;

let pageObserver = null;
let pageLoading = false;
let pageFailed = false;
let notesQueryTimerId = null;
let notesQueryController = null;
let notesQuerySequence = 0;
let notesLoadSequence = 0;

async function fetchNotesMetadata({ searchTerm = '', tags = [], cursor, signal } = {}) {
    const data = await listNotes({ limit: isMobileLayout() ? 20 : 100, searchTerm, tags, cursor, signal });

    return {
        notes: (Array.isArray(data?.notes) ? data.notes : []).map(noteToSummary),
        publicDefaultHashId: data?.public_default_hash_id || null,
        nextCursor: data?.next_cursor || null
    };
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

export async function loadNotesPage() {
    void refreshAvailableTags();
    const sequence = ++notesLoadSequence;
    try {
        const data = await fetchNotesMetadata();
        if (sequence !== notesLoadSequence) return { ready: false };
        applyNotesList(data);
        if (hasServerFilters()) {
            await refreshNotesView();
        } else {
            resetSearchState();
            renderNotesList();
        }
        return { ready: sequence === notesLoadSequence };
    } catch (error) {
        if (sequence !== notesLoadSequence) return { ready: false };
        console.error('Error loading notes:', error);
        const notesList = document.getElementById('notesList');
        if (notesList) {
            notesList.innerHTML = '<div class="empty-state wp-empty"><p>Could not load notes</p></div>';
        }
        return { ready: false };
    }
}

export function resetPageRequest() {
    pageObserver?.disconnect();
    pageLoading = false;
    pageFailed = false;
    notesQueryController?.abort();
    notesQueryController = null;
    notesQuerySequence += 1;
}

function disconnectPageObserver() {
    pageObserver?.disconnect();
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
    const queryRevision = state.searchRevision;
    try {
        const data = await fetchNotesMetadata({
            searchTerm, tags: getActiveTagFilters(), cursor, signal: notesQueryController.signal
        });
        if (sequence !== notesQuerySequence) return;
        if (!applyNotesPage(data.notes, data.nextCursor, { filtered, append: true, queryRevision })) return;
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

    if (!searchTerm && !tags.length) {
        resetSearchState();
        renderNotesList('');
        return;
    }

    const requestSequence = notesQuerySequence;
    notesQueryController = new AbortController();
    const queryRevision = beginSearch(searchTerm);
    renderNotesList(searchTerm);

    try {
        const data = await fetchNotesMetadata({
            searchTerm,
            tags,
            signal: notesQueryController.signal
        });
        if (requestSequence !== notesQuerySequence) return;

        if (!applyNotesPage(data.notes, data.nextCursor, { filtered: true, queryRevision })) return;
        renderNotesList(searchTerm);
    } catch (error) {
        if (error?.name === 'AbortError' || requestSequence !== notesQuerySequence) return;
        if (!applyNotesPage([], null, { filtered: true, queryRevision })) return;
        console.error('Error searching notes:', error);
        const notesList = document.getElementById('notesList');
        if (notesList) {
            notesList.innerHTML = '<div class="empty-state wp-empty"><p>Could not search notes</p></div>';
        }
    }
}

export function filterNotes(e) {
    const searchTerm = e?.target?.value ?? currentSearchTerm();
    beginSearch(searchTerm);
    applySearchHighlights(state.searchTerm);
    clearTimeout(notesQueryTimerId);
    resetPageRequest();

    if (!hasServerFilters(state.searchTerm)) {
        refreshNotesView();
        return;
    }

    renderNotesList(state.searchTerm);
    notesQueryTimerId = setTimeout(() => {
        refreshNotesView();
    }, SEARCH_DEBOUNCE_MS);
}

bindNotesListPager({
    disconnect: disconnectPageObserver,
    renderPageButton
});
