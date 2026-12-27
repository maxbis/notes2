// PDF export functionality
import { getEditorHtml } from './editor.js';
import { escapeHtml } from './utils.js';
import { renderNoteCode } from './public-code.js';

// Use the same theme and content rules as View. Only paper layout belongs here.
const PRINT_DOCUMENT_STYLES = `
    @page {
        size: A4;
        margin: 16mm 18mm 19mm;

        /* Reserve the header so the browser does not insert a date or filename. */
        @top-center { content: " "; }
        @bottom-right {
            content: counter(page) " / " counter(pages);
            font: 9pt system-ui, sans-serif;
            color: #65686f;
            font-variant-numeric: tabular-nums;
        }
    }

    html, body.wp-theme {
        min-height: 0;
        height: auto;
        background: white;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
    }

    .print-title {
        margin: 0 0 1.3rem;
        padding-bottom: 0.68rem;
        border-bottom: 1px solid var(--wp-border-subtle);
        font-size: 1.6rem;
        font-weight: 700;
        line-height: 1.2;
        letter-spacing: -0.04em;
        overflow-wrap: anywhere;
    }

    .print-shell .editor-content {
        max-width: none;
        margin: 0;
        padding: 0;
        overflow: visible;
        scrollbar-gutter: auto;
        overflow-wrap: anywhere;
        orphans: 3;
        widows: 3;
    }

    .print-title, .editor-content :is(h1, h2, h3, h4, h5, h6) {
        break-after: avoid-page;
        break-inside: avoid;
    }

    .editor-content :is(img, svg, blockquote, tr) {
        max-width: 100%;
        break-inside: avoid;
    }

    .editor-content img { height: auto; }
    .print-shell .editor-content table {
        display: table;
        white-space: normal;
        overflow: visible;
    }
    .print-shell .editor-content :is(td, th) { overflow-wrap: anywhere; }
    .print-shell .editor-content pre,
    .print-shell .editor-content pre code.hljs {
        overflow: visible;
    }

    /* Keep short snippets together, but let longer listings flow across pages. */
    .editor-content pre:not(:has(.code-number[data-line="10"])) { break-inside: avoid; }

    /* No space needed for the on-screen copy control. */
    .public-view .editor-content pre { padding-right: 0.8rem; }
`;

export async function exportNoteToPdf(note = null) {
    const title = (note ? note.title : document.getElementById('noteTitle')?.value)?.trim() || 'Untitled Note';
    const content = note ? note.content : getEditorHtml();

    if (!content || content.trim().length === 0) {
        alert('There is no content to export.');
        return;
    }

    const printableHtml = buildPrintableDocument(title, content);
    openPrintFrame(printableHtml);
}

export function buildPrintableDocument(title, content) {
    const escapedTitle = escapeHtml(title);
    const documentTitle = escapeHtml(createFilename(title));
    const baseHref = escapeHtml(document.baseURI);
    const styles = ['warm-paper/warm-paper.css', 'style.css', 'vendor/github.min.css']
        .map(path => {
            const url = new URL('../' + path, import.meta.url);
            const loaded = Array.from(document.styleSheets).find(sheet =>
                sheet.href && sheet.href.split('?')[0] === url.href);
            return `<link rel="stylesheet" href="${escapeHtml(loaded?.href || url.href)}">`;
        }).join('\n    ');
    const printableContent = sanitizePrintableHtml(content);

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${documentTitle}</title>
    <base href="${baseHref}">
    ${styles}
    <style>${PRINT_DOCUMENT_STYLES}</style>
</head>
<body class="wp-theme">
    <main class="print-shell public-view">
        <h1 class="print-title">${escapedTitle}</h1>
        <article class="editor-content">${printableContent}</article>
    </main>
</body>
</html>`;
}

function createFilename(title) {
    return (title || 'note')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'note';
}

function sanitizePrintableHtml(html) {
    const template = document.createElement('template');
    template.innerHTML = String(html || '');

    template.content.querySelectorAll('script, style, iframe, object, embed').forEach((node) => {
        node.remove();
    });

    template.content.querySelectorAll('*').forEach((element) => {
        Array.from(element.attributes).forEach((attribute) => {
            const name = attribute.name.toLowerCase();
            const value = attribute.value.trim();

            if (name.startsWith('on')) {
                element.removeAttribute(attribute.name);
                return;
            }

            if ((name === 'href' || name === 'src') && /^javascript:/i.test(value)) {
                element.removeAttribute(attribute.name);
            }
        });
    });

    renderNoteCode(template.content, { copyButton: false });
    return template.innerHTML;
}

function openPrintFrame(printableHtml) {
    const existingFrame = document.getElementById('notePdfPrintFrame');
    if (existingFrame) {
        existingFrame.remove();
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'notePdfPrintFrame';
    iframe.setAttribute('title', 'PDF print frame');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    const cleanup = () => {
        window.setTimeout(() => {
            iframe.remove();
        }, 1000);
    };

    iframe.addEventListener('load', () => {
        const frameWindow = iframe.contentWindow;
        if (!frameWindow) {
            cleanup();
            alert('Failed to open the print view. Please try again.');
            return;
        }

        const handleAfterPrint = () => {
            frameWindow.removeEventListener('afterprint', handleAfterPrint);
            cleanup();
        };

        frameWindow.addEventListener('afterprint', handleAfterPrint);
        frameWindow.focus();
        frameWindow.print();
    }, { once: true });

    // Load the theme, syntax styles and images before opening the print dialog.
    iframe.srcdoc = printableHtml;
    document.body.appendChild(iframe);
}
