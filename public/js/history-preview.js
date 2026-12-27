import { escapeHtml } from './utils.js';

// Reuse the note's theme and content rules so saved todo metadata renders exactly
// as in the editor. Only the frame layout differs; no editing code runs here.
export function buildHistoryPreviewDocument(content) {
    const styleOrigin = new URL(import.meta.url).origin;
    const styles = ['warm-paper/warm-paper.css', 'style.css'].map(path => {
        const url = new URL('../' + path, import.meta.url);
        const loaded = Array.from(document.styleSheets).find(sheet =>
            sheet.href && sheet.href.split('?')[0] === url.href);
        return `<link rel="stylesheet" href="${escapeHtml(loaded?.href || url.href)}">`;
    }).join('\n');
    return `<!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' ${styleOrigin}; base-uri 'none'; form-action 'none'">
        ${styles}
        <style>
            body.wp-theme { min-height: 0; background: var(--wp-surface-panel); }
            .history-preview .editor-content {
                max-width: none; margin: 0; padding: 20px; overflow: visible;
                scrollbar-gutter: auto; overflow-wrap: anywhere; cursor: default;
            }
            .history-preview .todo-checkbox, .history-preview a { pointer-events: none; cursor: default; }
        </style>
        </head><body class="wp-theme"><main class="history-preview public-view">
        <article class="editor-content">${content}</article>
        </main></body></html>`;
}
