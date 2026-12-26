import { API_ENDPOINT } from './state.js';

export async function loadGroups() {
    const response = await fetch(API_ENDPOINT + '?view=groups');
    if (!response.ok) throw new Error('Could not load note groups.');
    const names = new Map();
    for (const raw of (await response.json()).groups) {
        const name = raw.trim();
        const key = name.toLowerCase();
        if (key && !names.has(key)) names.set(key, name);
    }
    return [...names.values()];
}

export function initGroupAutocomplete() {
    const input = document.getElementById('noteTitle');
    const list = document.getElementById('groupSuggestions');
    if (!input || !list) return;

    let request;
    let active = -1;
    let revision = 0;

    function close() {
        revision++;
        active = -1;
        list.hidden = true;
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
    }

    function completion() {
        const { value, selectionStart: caret, selectionEnd } = input;
        if (input.disabled || input.readOnly || caret !== selectionEnd) return null;
        const first = value.indexOf('.');
        const child = first >= 0 && caret > first;
        const end = child ? value.indexOf('.', first + 1) : first;
        if (end >= 0 && caret > end) return null;
        const parent = child ? value.slice(0, first).trim().toLowerCase() : '';
        const segment = value.slice(child ? first + 1 : 0, end < 0 ? value.length : end).trim();
        if (child ? !parent || (end >= 0 && !segment) : !segment) return null;
        return { parent, query: segment.toLowerCase(), end: end < 0 ? value.length : end + 1 };
    }

    function render(groups) {
        const context = completion();
        if (!context || document.activeElement !== input) return;
        const matches = groups.filter(name => {
            const parts = name.toLowerCase().split('.');
            const segment = parts.pop();
            return (parts[0] || '') === context.parent && segment.startsWith(context.query);
        }).slice(0, 6);
        if (!matches.length) return;
        list.replaceChildren(...matches.map((name, index) => {
            const option = document.createElement('div');
            option.id = 'group-option-' + index;
            option.setAttribute('role', 'option');
            option.setAttribute('aria-selected', 'false');
            option.textContent = name + '.';
            return option;
        }));
        list.hidden = false;
        input.setAttribute('aria-expanded', 'true');
    }

    async function suggest() {
        close();
        if (!completion()) return;
        const current = revision;
        request ??= loadGroups().catch(() => []);
        const groups = await request;
        if (revision === current) render(groups);
    }

    function accept(option) {
        const context = completion();
        if (!context) return close();
        input.setRangeText(option.textContent, 0, context.end, 'end');
        close();
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    input.addEventListener('input', event => {
        if (event.isComposing) close();
        else suggest();
    });
    input.addEventListener('blur', () => {
        request = null;
        close();
    });
    input.addEventListener('click', close);
    input.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Escape' || event.key === 'ArrowLeft' || event.key === 'ArrowRight' ||
            event.key === 'Home' || event.key === 'End') return close();
        if (list.hidden) return;
        const options = list.children;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (active >= 0) options[active].setAttribute('aria-selected', 'false');
            active = event.key === 'ArrowDown' ? (active + 1) % options.length
                : (active <= 0 ? options.length : active) - 1;
            options[active].setAttribute('aria-selected', 'true');
            input.setAttribute('aria-activedescendant', options[active].id);
            options[active].scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) {
            event.preventDefault();
            accept(options[Math.max(0, active)]);
        }
    });
    list.addEventListener('pointerdown', event => event.preventDefault());
    list.addEventListener('click', event => {
        if (event.target.matches('[role="option"]')) accept(event.target);
    });
}
