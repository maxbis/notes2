// Shared save feedback and the editor's single Updated timestamp.
import state from './state.js';

const activeSaves = new Map();
let refreshTimer = null;

function parseUpdatedTime(value) {
    if (!value) return null;
    // MySQL timestamps have no zone and represent the same local time as before.
    const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
    return Number.isNaN(date.getTime()) ? null : date;
}

export function formatUpdatedTime(value, now = new Date()) {
    const date = parseUpdatedTime(value);
    if (!date) return '';
    const day = date.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const label = day === now.toDateString() ? 'today'
        : day === yesterday.toDateString() ? 'yesterday'
        : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const time = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    return `Updated ${label} at ${time}`;
}

export function isNoteSaving() {
    return [...activeSaves.values()].some(epoch => epoch === state.activeNoteEpoch);
}

export function beginNoteSave() {
    const token = Symbol();
    activeSaves.set(token, state.activeNoteEpoch);
    updateUnsavedIndicator();
    return () => {
        activeSaves.delete(token);
        updateUnsavedIndicator();
    };
}

export function updateNoteStatus() {
    const element = document.getElementById('noteMeta');
    if (!element) return;
    const date = parseUpdatedTime(state.currentNote?.updated_at);
    const text = isNoteSaving() ? 'Saving…'
        : state.hasUnsavedChanges ? 'Unsaved changes'
        : formatUpdatedTime(date);
    if (element.textContent !== text) element.textContent = text;
    element.title = date ? 'Updated ' + date.toLocaleString('en-GB', { hourCycle: 'h23' }) : '';
}

export function initNoteStatus() {
    if (refreshTimer !== null) return;
    // Relative dates must roll over even when the note stays open overnight.
    refreshTimer = setInterval(updateNoteStatus, 60000);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) updateNoteStatus();
    });
    updateNoteStatus();
}

export function updateUnsavedIndicator() {
    updateNoteStatus();
    const indicator = document.getElementById('unsavedIndicator');
    if (!indicator) return;
    const saving = isNoteSaving();
    const visible = state.hasUnsavedChanges || saving;
    indicator.classList.toggle('visible', visible);
    indicator.setAttribute('tabindex', visible ? '0' : '-1');
    const label = saving ? 'Saving…'
        : state.hasUnsavedChanges ? 'Unsaved changes — click to save now' : 'Saved';
    indicator.title = label;
    indicator.setAttribute('aria-label', label);
}
