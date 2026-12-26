import state, { replaceDraftTags, replaceAvailableTags, touchAvailableTags, resetSearchState } from './state.js';
import { normalizeSingleTag, normalizeTagList, tagsEqual } from './tag-values.js';
export { normalizeTagList, tagsEqual } from './tag-values.js';
import { getTags } from './api.js';
import { escapeHtml } from './utils.js';

const DEFAULT_VISIBLE_SIDEBAR_TAGS = 3;
let tagChangeHandler = null;

export function getCurrentTags() {
    return normalizeTagList(state.currentTags);
}

export function setCurrentTags(tags) {
    replaceDraftTags(tags);
    renderTagEditor();
}

export function addTag(tag) {
    const normalized = normalizeSingleTag(tag);
    if (!normalized) return false;
    const next = normalizeTagList([...state.currentTags, normalized]);
    if (tagsEqual(next, state.currentTags)) return false;
    replaceDraftTags(next);
    renderTagEditor();
    return true;
}

export function removeTag(tag) {
    const normalized = normalizeSingleTag(tag);
    const next = normalizeTagList(state.currentTags.filter(value => value !== normalized));
    if (tagsEqual(next, state.currentTags)) return false;
    replaceDraftTags(next);
    renderTagEditor();
    return true;
}

export function clearActiveTagFilters() {
    state.activeTagFilters = [];
    resetSearchState();
    renderSidebarTagFilters();
}

export function toggleActiveTagFilter(tag) {
    const normalized = normalizeSingleTag(tag);
    if (!normalized) return false;
    const exists = state.activeTagFilters.includes(normalized);
    state.activeTagFilters = exists
        ? state.activeTagFilters.filter(value => value !== normalized)
        : normalizeTagList([...state.activeTagFilters, normalized]);
    resetSearchState({ searchTerm: state.searchTerm });
    renderSidebarTagFilters();
    return true;
}

export function getActiveTagFilters() {
    return normalizeTagList(state.activeTagFilters);
}

let tagRequest = null;
let tagLoadFailed = false;

export async function refreshAvailableTags() {
    tagRequest?.abort();
    const request = new AbortController();
    tagRequest = request;
    try {
        const data = await getTags(request.signal);
        if (request.signal.aborted) return;
        if (!Array.isArray(data?.tags)) {
            throw new Error('Invalid tag list');
        }
        replaceAvailableTags(data.tags);
        tagLoadFailed = false;
    } catch (error) {
        if (request.signal.aborted) return;
        tagLoadFailed = true;
        console.error('Error loading tags:', error);
    }
    renderSidebarTagFilters();
}

// Content-only autosaves change recency but do not require a new aggregate query.
export function updateTagsAfterSave(note, forceRefresh = false, previousTags = state.savedTags) {
    if (forceRefresh || !tagsEqual(previousTags, note.tags)) {
        void refreshAvailableTags();
        return;
    }
    if (!state.savedTags.length) return;
    touchAvailableTags(note);
    renderSidebarTagFilters();
}

function rankSidebarTags(tags, active) {
    return [...tags].sort((left, right) => {
        const leftActive = active.includes(left.tag);
        const rightActive = active.includes(right.tag);
        if (leftActive !== rightActive) return leftActive ? -1 : 1;
        if (right.lastUsedAt !== left.lastUsedAt) return right.lastUsedAt.localeCompare(left.lastUsedAt);
        if (right.count !== left.count) return right.count - left.count;
        return left.tag.localeCompare(right.tag);
    });
}

export function renderTagEditor() {
    const editors = [
        { chipsEl: document.getElementById('tagChips'), inputEl: document.getElementById('tagInput') },
        { chipsEl: document.getElementById('tagChipsInspector'), inputEl: document.getElementById('tagInputInspector') }
    ].filter(({ chipsEl, inputEl }) => chipsEl && inputEl);
    if (!editors.length) return;

    const markup = state.currentTags.map(tag => `
        <button type="button" class="tag-chip removable" data-tag="${escapeHtml(tag)}" aria-label="Remove tag ${escapeHtml(tag)}">
            <span class="tag-chip-label">${escapeHtml(tag)}</span>
            <span class="tag-chip-remove" aria-hidden="true">×</span>
        </button>
    `).join('');

    editors.forEach(({ chipsEl, inputEl }) => {
        chipsEl.innerHTML = markup;
        chipsEl.querySelectorAll('.tag-chip.removable').forEach(button => {
            button.addEventListener('click', () => {
                if (removeTag(button.dataset.tag || '')) {
                    if (typeof tagChangeHandler === 'function') tagChangeHandler();
                    inputEl.focus();
                }
            });
        });
    });
}

export function renderSidebarTagFilters() {
    const container = document.getElementById('tagFilters');
    if (!container) return;

    const active = getActiveTagFilters();
    // Keep a selected filter removable even after its final note loses that tag.
    const missing = active.filter(tag => !state.availableTags.some(item => item.tag === tag));
    const allTags = rankSidebarTags([
        ...state.availableTags,
        ...missing.map(tag => ({ tag, count: 0, lastUsedAt: '' }))
    ], active);

    if (!allTags.length && !tagLoadFailed) {
        state.showAllSidebarTags = false;
        container.innerHTML = '';
        container.hidden = true;
        return;
    }

    const primaryTags = [];
    const overflowTags = [];
    for (const tagMeta of allTags) {
        const isActive = active.includes(tagMeta.tag);
        if (isActive || primaryTags.length < DEFAULT_VISIBLE_SIDEBAR_TAGS) {
            primaryTags.push(tagMeta);
        } else {
            overflowTags.push(tagMeta);
        }
    }

    const visibleTags = state.showAllSidebarTags
        ? [...primaryTags, ...overflowTags]
        : primaryTags;
    const hiddenCount = overflowTags.length;

    container.hidden = false;
    const clearButton = active.length
        ? `<button type="button" class="tag-filter-clear" id="clearTagFiltersBtn">Clear</button>`
        : '';
    const moreButton = hiddenCount > 0
        ? `<button type="button" class="tag-filter-more" id="toggleTagFiltersBtn" aria-expanded="${state.showAllSidebarTags}">${state.showAllSidebarTags ? 'Show less' : `+${hiddenCount} more`}</button>`
        : '';

    container.innerHTML = `
        <div class="tag-filter-header">
            <span class="tag-filter-title">Tags</span>
            <div class="tag-filter-actions">
                ${tagLoadFailed ? '<button type="button" class="tag-filter-more" id="retryTagsBtn">Retry loading tags</button>' : ''}
                ${moreButton}
                ${clearButton}
            </div>
        </div>
        <div class="tag-filter-chips compact">
            ${visibleTags.map(({ tag, count }) => `
                <button type="button" class="tag-chip sidebar ${active.includes(tag) ? 'active' : ''}" data-tag="${escapeHtml(tag)}">
                    <span class="tag-chip-label">${escapeHtml(tag)}</span>
                    <span class="tag-chip-count">${count}</span>
                </button>
            `).join('')}
        </div>
    `;

    container.querySelector('#retryTagsBtn')?.addEventListener('click', refreshAvailableTags);
    container.querySelectorAll('.tag-chip.sidebar').forEach(button => {
        button.addEventListener('click', () => {
            toggleActiveTagFilter(button.dataset.tag || '');
            document.getElementById('searchInput')?.dispatchEvent(new Event('input'));
        });
    });

    const clearBtn = document.getElementById('clearTagFiltersBtn');
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            clearActiveTagFilters();
            document.getElementById('searchInput')?.dispatchEvent(new Event('input'));
        });
    }

    const toggleBtn = document.getElementById('toggleTagFiltersBtn');
    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            state.showAllSidebarTags = !state.showAllSidebarTags;
            renderSidebarTagFilters();
        });
    }
}

export function initTagInput(onChange) {
    tagChangeHandler = onChange;
    const inputs = [document.getElementById('tagInput'), document.getElementById('tagInputInspector')]
        .filter(Boolean);
    if (!inputs.length) return;

    inputs.forEach((inputEl) => {
        const commitPendingValue = () => {
            const value = inputEl.value;
            inputEl.value = '';
            const changed = addTag(value);
            if (changed) onChange();
        };

        inputEl.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                commitPendingValue();
                return;
            }
            if (event.key === 'Backspace' && inputEl.value === '' && state.currentTags.length > 0) {
                event.preventDefault();
                const lastTag = state.currentTags[state.currentTags.length - 1];
                if (removeTag(lastTag)) onChange();
            }
        });

        inputEl.addEventListener('blur', () => {
            if (inputEl.value.trim() !== '') {
                commitPendingValue();
            }
        });
    });
}
