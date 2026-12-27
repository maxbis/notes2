let closeActiveMenu = null;

// Folder and note menus share styling, dismissal, and keyboard navigation.
export function openListContextMenu(className, point, items) {
    closeActiveMenu?.();
    const previousFocus = document.activeElement;
    const menu = document.createElement('div');
    menu.className = `list-context-menu ${className}`;
    menu.setAttribute('role', 'menu');

    function close(restoreFocus = false) {
        menu.remove();
        document.removeEventListener('pointerdown', dismiss, true);
        document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('scroll', dismiss, true);
        window.removeEventListener('resize', dismiss);
        if (closeActiveMenu === close) closeActiveMenu = null;
        if (restoreFocus && previousFocus?.isConnected) previousFocus.focus();
    }

    function dismiss(event) {
        if (menu.contains(event.target)) return;
        close();
    }

    function onKeyDown(event) {
        const buttons = [...menu.querySelectorAll('button:enabled')];
        const index = buttons.indexOf(document.activeElement);
        if (event.key === 'Escape' || event.key === 'Tab') {
            if (event.key === 'Escape') event.preventDefault();
            close(true);
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
                : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
            buttons[next].focus();
        }
    }

    for (const { label, title, action, separator = false, disabled = false, checked } of items) {
        if (separator) {
            const divider = document.createElement('div');
            divider.className = 'list-context-menu-separator';
            divider.setAttribute('role', 'separator');
            menu.append(divider);
            continue;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.disabled = disabled;
        button.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemradio');
        if (checked !== undefined) button.setAttribute('aria-checked', String(checked));
        button.textContent = label;
        if (title) button.title = title;
        button.onclick = () => {
            close(true);
            action();
        };
        menu.append(button);
    }
    document.body.append(menu);
    menu.style.left = Math.max(8, Math.min(point.x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(point.y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    menu.querySelector('button:enabled')?.focus();
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    closeActiveMenu = close;
}
