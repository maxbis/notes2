import { getEditorHtml } from './editor.js';

function escapeText(text) {
    return text.replace(/\u200B/g, '').replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/([\\`*_{}\[\]<>~|])/g, '\\$1')
        .replace(/(^|\n)(\s*)(#{1,6}|>|[-+]|\d+[.)])(?=\s)/g, '$1$2\\$3');
}

function destination(value) {
    if (!value || /^(?:javascript|vbscript):/i.test(value.trim())) return '';
    // Downloads have no page base URL, so resolve relative references now.
    try { return new URL(value, document.baseURI).href.replace(/[<>\s]/g, c => encodeURIComponent(c)); }
    catch { return ''; }
}

export function convertHtmlToMarkdown(html) {
    const template = document.createElement('template');
    template.innerHTML = String(html || '');
    template.content.querySelectorAll('script, style, iframe, object, embed, .todo-checkbox, .code-copy, .code-number')
        .forEach(node => node.remove());

    const children = node => Array.from(node.childNodes).map(render).reduce((output, part) => {
        // Merge block boundaries without collapsing whitespace inside code.
        if (/\n\s*$/.test(output) && /^\s*\n/.test(part)) {
            return output.replace(/\s+$/, '') + '\n\n' + part.replace(/^\s+/, '');
        }
        return output + part;
    }, '');
    const block = text => `\n\n${text.trim()}\n\n`;
    function render(node) {
        if (node.nodeType === Node.TEXT_NODE) return escapeText(node.textContent);
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        const tag = node.tagName.toLowerCase();
        if (tag === 'pre') {
            const code = node.querySelector('code') || node;
            const text = code.textContent.replace(/\r\n?/g, '\n');
            const runs = text.match(/`+/g) || [];
            const fence = '`'.repeat(Math.max(3, ...runs.map(run => run.length + 1)));
            const language = code.className.match(/(?:^|\s)language-([\w+-]+)/)?.[1] || '';
            // Do not trim code: leading spaces and blank lines are meaningful.
            return `\n\n${fence}${language}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}\n\n`;
        }
        if (tag === 'code') {
            const text = node.textContent.replace(/\n/g, ' ');
            if (!text) return '';
            const fence = '`'.repeat(Math.max(1, ...(text.match(/`+/g) || []).map(run => run.length + 1)));
            const pad = /^[` ]|[` ]$/.test(text) ? ' ' : '';
            return `${fence}${pad}${text}${pad}${fence}`;
        }
        if (tag === 'ul' || tag === 'ol') {
            const items = Array.from(node.children).filter(el => el.tagName === 'LI');
            let number = Number(node.getAttribute('start')) || 1;
            return block(items.map(item => {
                if (item.hasAttribute('value')) number = Number(item.getAttribute('value')) || 1;
                const marker = tag === 'ol' ? `${number++}. ` : '- ';
                const checkbox = Array.from(item.querySelectorAll('input[type="checkbox"]'))
                    .find(input => input.closest('li') === item);
                const task = node.classList.contains('todo-list') || checkbox;
                const checked = item.hasAttribute('data-todo-completed-at') || checkbox?.checked;
                const content = children(item).trim();
                const lines = `${task ? `[${checked ? 'x' : ' '}] ` : ''}${content}`.split('\n');
                return marker + lines.join('\n' + ' '.repeat(marker.length));
            }).join('\n'));
        }
        if (tag === 'table') {
            const rows = Array.from(node.rows);
            if (!rows.length) return '';
            const width = Math.max(...rows.map(row => row.cells.length));
            const lines = rows.map(row => {
                const cells = Array.from(row.cells).map(cell => children(cell).trim()
                    .replace(/(?<!\\)\|/g, '\\|').replace(/\n+/g, '<br>'));
                while (cells.length < width) cells.push('');
                return `| ${cells.join(' | ')} |`;
            });
            // Markdown tables require a header, even when the editor uses td cells.
            lines.splice(1, 0, `| ${Array(width).fill('---').join(' | ')} |`);
            return block(lines.join('\n'));
        }
        if (tag === 'img') {
            const src = destination(node.getAttribute('src'));
            return src ? `![${escapeText(node.getAttribute('alt') || '')}](<${src}>)` : '';
        }
        const text = children(node);
        if (tag === 'a') {
            const href = destination(node.getAttribute('href'));
            return href ? `[${text.trim() || escapeText(href)}](<${href}>)` : text;
        }
        if (/^h[1-6]$/.test(tag)) return block(`${'#'.repeat(Number(tag[1]))} ${text.trim()}`);
        if (tag === 'strong' || tag === 'b') return text.trim() ? text.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1**$2**$3') : text;
        if (tag === 'em' || tag === 'i') return text.trim() ? text.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1*$2*$3') : text;
        if (tag === 's' || tag === 'del' || tag === 'strike') return text.trim() ? text.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1~~$2~~$3') : text;
        if (tag === 'blockquote') return block(text.trim().split('\n').map(line => `> ${line}`).join('\n'));
        if (tag === 'hr') return block('---');
        if (tag === 'br') return '  \n';
        if (['p', 'div', 'section', 'article', 'header', 'footer', 'li'].includes(tag)) return block(text);
        return text;
    }
    return children(template.content).trim() + '\n';
}

export function markdownFilename(title) {
    const name = String(title || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
        .replace(/[. ]+$/g, '').slice(0, 180) || 'Untitled Note';
    return `${name}.md`;
}

export function exportNoteToMarkdown(note = null) {
    const title = note ? note.title : document.getElementById('noteTitle')?.value || '';
    const markdown = convertHtmlToMarkdown(note ? note.content : getEditorHtml());
    if (!markdown.trim()) {
        alert('There is no content to export.');
        return;
    }
    const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = markdownFilename(title);
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
