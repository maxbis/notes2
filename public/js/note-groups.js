import { getGroups } from './api.js';

export async function loadGroups() {
    const { groups } = await getGroups();
    const names = new Map();
    for (const raw of groups) {
        const name = raw.trim();
        const key = name.toLowerCase();
        if (key && !names.has(key)) names.set(key, name);
    }
    return [...names.values()];
}

export function splitTitle(raw) {
    const title = (raw || '').trim();
    const first = title.indexOf('.');
    if (first <= 0) return { parent: 'Other', title };

    const parent = title.slice(0, first).trim();
    const rest = title.slice(first + 1).trim();
    const second = rest.indexOf('.');
    // A doubled separator starts a literal title. Keep decimal points in titles.
    if (second === 0) return { parent, title: rest.slice(1).trim() };
    if (second < 0 || (/\d/.test(rest[second - 1]) && /\d/.test(rest[second + 1]))) {
        return { parent, title: rest };
    }
    return { parent, child: rest.slice(0, second).trim(), title: rest.slice(second + 1).trim() };
}

export function groupPath(raw) {
    const { parent, child } = splitTitle(raw);
    return child ? parent + '.' + child : parent;
}

export function movedTitle(raw, path) {
    const { title } = splitTitle(raw);
    if (path.toLowerCase() === 'other' && !title.includes('.') && title) return title;
    // Keep dotted titles literal at the top level, and disambiguate e.g. Week1.2.
    if (!path.includes('.') && title.includes('.')) return path + '..' + title;
    const separator = path.includes('.') && /\d$/.test(path) && /^\d/.test(title) ? '. ' : '.';
    return path + separator + title;
}

export function groupSegmentName(path) {
    const parts = String(path || '').split('.');
    return parts[parts.length - 1] || '';
}

export function renamedGroupPath(path, name) {
    return String(path).includes('.') ? String(path).slice(0, String(path).indexOf('.')) + '.' + name : name;
}

export function noteInGroupPath(title, path) {
    const current = groupPath(title).toLowerCase();
    const target = String(path || '').toLowerCase();
    return Boolean(target) && (current === target || current.startsWith(target + '.'));
}

export function validGroupSegment(name) {
    return /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(name)
        && name.toLowerCase() !== 'other'
        && name.length <= 40;
}
