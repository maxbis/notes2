// Utility functions

export function isMobileLayout() {
    const mobileLayoutQuery = [
        '(max-width: 768px)',
        '(max-height: 500px) and (orientation: landscape) and (pointer: coarse)',
    ].join(', ');

    return Boolean(window.matchMedia && window.matchMedia(mobileLayoutQuery).matches);
}

export function getPublicLink(publicToken) {
    if (!publicToken) return '';
    const u = new URL('public/', window.location.href);
    u.searchParams.set('id', publicToken);
    return u.toString();
}

export function getEditorLink(hashId) {
    if (!hashId) return '';
    const u = new URL('app.php', window.location.href);
    u.searchParams.set('note', hashId);
    return u.toString();
}

export function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

export function stripHtmlTags(html) {
    // Create a temporary DOM element to parse HTML
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    // Get text content which automatically strips all HTML tags
    return tmp.textContent || tmp.innerText || '';
}

function normalizeNoteTextContent(content) {
    return stripHtmlTags(content || '')
        .replace(/\u00a0/g, ' ')
        .replace(/\u200b/g, '')
        .trim()
        .toLowerCase();
}

/** Returns true if the note has meaningful content (title, tags, or non-empty text after stripping HTML). */
export function hasMeaningfulNoteContent(title, content, tags = []) {
    const titleTrimmed = (title || '').trim();
    const textFromContent = normalizeNoteTextContent(content);
    if (titleTrimmed.length > 0) return true;
    if (Array.isArray(tags) && tags.some(tag => String(tag ?? '').trim() !== '')) return true;
    if (textFromContent.length === 0) return false;
    // The new-note placeholder should never count as real content.
    return textFromContent !== 'empty note';
}

const sidebarMonth = new Intl.DateTimeFormat('en-US', { month: 'short' });

export function formatDate(dateString, now = new Date()) {
    if (!dateString) return '';
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return '';

    // Compare local calendar days so midnight and daylight saving changes work.
    if (date.toDateString() === now.toDateString()) {
        const minutes = Math.floor((now - date) / 60000);
        if (minutes < 1) return 'Just now';
        if (minutes < 60) return `${minutes}m ago`;
        return `${Math.floor(minutes / 60)}h ago`;
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';

    const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`;
    return `${date.getDate()} ${sidebarMonth.format(date)}${year}`;
}
