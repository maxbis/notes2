export function renderNoteCode(container, { copyButton = true } = {}) {
    function numberLines(pre, code, count) {
        pre.classList.add('numbered-code');
        pre.style.setProperty('--line-digits', String(count).length);
        let line = 0;
        function marker() {
            const span = document.createElement('span');
            span.className = 'code-number';
            span.setAttribute('aria-hidden', 'true');
            span.dataset.line = ++line;
            return span;
        }

        // Anchor numbers at actual newlines inside highlighted tokens. Soft wraps
        // move the next marker with its text, even when the viewport changes.
        const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) {
            if (walker.currentNode.data.includes('\n')) nodes.push(walker.currentNode);
        }
        code.prepend(marker());
        for (const node of nodes) {
            const fragment = document.createDocumentFragment();
            const parts = node.data.split('\n');
            parts.forEach((part, i) => {
                if (i) {
                    fragment.append('\n');
                    if (line < count) fragment.append(marker());
                }
                fragment.append(part);
            });
            node.replaceWith(fragment);
        }
    }

    function addCopyButton(pre, text) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'code-copy';
        button.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1"/></svg>';
        function label(message) {
            button.title = message;
            button.setAttribute('aria-label', message);
        }
        let timer;
        function reset() {
            label('Copy code');
            button.removeAttribute('data-status');
        }
        reset();
        button.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(text);
                label('Copied');
                button.dataset.status = '✓';
            } catch {
                label('Copy failed. Select and copy the code manually.');
                button.dataset.status = 'Copy failed';
            }
            clearTimeout(timer);
            timer = setTimeout(reset, 2000);
        });
        pre.append(button);
    }

    container.querySelectorAll('pre').forEach(pre => {
        pre.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
        const text = pre.textContent;
        let code = pre.firstElementChild;
        if (code?.tagName !== 'CODE' || code.textContent !== text) {
            code = document.createElement('code');
            code.textContent = text;
            pre.replaceChildren(code);
        }
        window.hljs?.highlightElement(code);
        // A final newline terminates the last line, not an extra numbered row.
        const count = text.replace(/\n$/, '').split('\n').length;
        if (count >= 3) numberLines(pre, code, count);
        if (copyButton) addCopyButton(pre, text);
    });
}
