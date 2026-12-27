// Browser API only. Callers own cancellation, retry policy and editor state.
const API_ENDPOINT = 'api.php';

export class ApiError extends Error {
    constructor(status, data) {
        super(data?.error || `HTTP ${status}`);
        this.name = 'ApiError';
        this.status = status;
        this.data = data;
    }
}

async function request({ query, method, body, signal, keepalive }) {
    const options = { signal, keepalive };
    if (method) {
        options.method = method;
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(body);
    }

    const url = query ? `${API_ENDPOINT}?${new URLSearchParams(query)}` : API_ENDPOINT;
    const response = await fetch(url, options);
    const text = await response.text();
    let data;
    try {
        data = JSON.parse(text);
    } catch (cause) {
        const error = new Error(`Expected JSON from ${API_ENDPOINT} (HTTP ${response.status})`, { cause });
        error.status = response.status;
        throw error;
    }
    if (!response.ok || data?.error) throw new ApiError(response.status, data);
    return data;
}

export function listNotes({ limit, searchTerm, tags = [], cursor, snippets, signal }) {
    const query = new URLSearchParams({ view: 'list', limit });
    if (cursor) query.set('cursor', cursor);
    if (searchTerm) query.set('q', searchTerm);
    if (snippets) query.set('snippets', 'match');
    tags.forEach(tag => query.append('tags[]', tag));
    return request({ query, signal });
}

export function listOpenTodos({ limit, searchTerm, signal }) {
    return request({ query: { view: 'todos', limit, q: searchTerm }, signal });
}

export function getNote(id, signal) {
    return request({ query: { id }, signal });
}

export function getNoteVersion(id) {
    return request({ query: { id, fields: 'version,updated_at' } });
}

export function getNoteHistory(hashId, versionId, signal) {
    const query = { view: 'history', hash_id: hashId };
    if (versionId != null) query.version_id = versionId;
    return request({ query, signal });
}

export function restoreNoteVersion(hashId, versionId, expectedVersion) {
    return updateNote({ restore_version: { hash_id: hashId, version_id: versionId, expected_version: expectedVersion } });
}

export function getTags(signal) {
    return request({ query: { view: 'tags' }, signal });
}

export function getGroups() {
    return request({ query: { view: 'groups' } });
}

export function createNote(body, { keepalive } = {}) {
    return request({ method: 'POST', body, keepalive });
}

export function updateNote(body, { keepalive } = {}) {
    return request({ method: 'PUT', body, keepalive });
}

export function deleteNote(hashId) {
    return request({ method: 'DELETE', body: { hash_id: hashId } });
}

export function moveNote(hashId, title, version) {
    return updateNote({ move_note: { hash_id: hashId, title, expected_version: version } });
}

export function renameGroup(path, name, confirmMerge) {
    return updateNote({ rename_group: { path, name, confirm_merge: confirmMerge } });
}

export function setDefaultPublished(hashId) {
    return updateNote({ set_public_default: hashId });
}

export function updateNoteSharing(hashId, action) {
    return updateNote({ set_sharing: { hash_id: hashId, action } });
}

export function setPinned(hashId, isPinned) {
    return updateNote({ set_pinned: { hash_id: hashId, is_pinned: isPinned } });
}
