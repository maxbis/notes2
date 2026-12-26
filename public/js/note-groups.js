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
