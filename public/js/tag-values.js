// Pure tag normalization shared by state transitions and tag UI.
const MAX_TAG_LENGTH = 64;

export function normalizeSingleTag(tag) {
    const normalized = String(tag ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
        .slice(0, MAX_TAG_LENGTH)
        .trim();
    return normalized;
}

export function normalizeTagList(tags) {
    const unique = new Set();
    for (const tag of Array.isArray(tags) ? tags : []) {
        const normalized = normalizeSingleTag(tag);
        if (normalized) unique.add(normalized);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

export function tagsEqual(a, b) {
    const left = normalizeTagList(a);
    const right = normalizeTagList(b);
    if (left.length !== right.length) return false;
    return left.every((tag, index) => tag === right[index]);
}
