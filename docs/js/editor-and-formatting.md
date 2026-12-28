# Editor And Formatting

## Purpose

Explain how the note editor manages rich-text content, HTML mode, formatting controls, smart paste handling, and export-oriented content normalization.

## Location

- Editor HTML mode and serialization: `/Users/maxbisschop/dev/www/notes2/public/js/editor.js`
- Toolbar public entrypoint: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar.js`
- Toolbar selection, caret, and editor-state helpers: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-selection.js`
- Formatting toolbar setup and remaining commands: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-setup.js`
- Clear formatting: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-clear-format.js`
- Editor keyboard handling: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-keyboard.js`
- Small-text wrapping: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-small-text.js`
- Link insert and edit: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-link.js`
- Collapsible heading sections and heading-level changes: `/Users/maxbisschop/dev/www/notes2/public/js/collapsible-section.js`
- Desktop heading context menu: `/Users/maxbisschop/dev/www/notes2/public/js/heading-context-menu.js`
- Simple insertion helpers: `/Users/maxbisschop/dev/www/notes2/public/js/insert.js`
- Paste sanitization and markdown-aware import logic: `/Users/maxbisschop/dev/www/notes2/public/js/smart-paste.js`
- PDF export rendering: `/Users/maxbisschop/dev/www/notes2/public/js/pdf-export.js`

## Inputs/Outputs

- Inputs:
  - user typing in the contenteditable editor
  - toolbar clicks and keyboard shortcuts
  - pasted HTML or markdown-like text
  - HTML mode edits in the raw textarea
  - export actions for printable output
- Outputs:
  - normalized editor HTML used by save and compare operations
  - formatted blocks, links, indentation classes, and inserted content
  - sanitized pasted markup
  - printable HTML used for browser PDF export

## Flow/Behavior

1. Rich-text mode uses the `#noteContent` contenteditable element as the primary editor surface.
2. HTML mode switches editing to a textarea while preserving a canonical raw HTML string in state.
3. `getEditorHtml()` returns:
   - the canonical raw HTML when HTML mode is active
   - the live `innerHTML` when rich-text mode is active
4. `formatHtmlForDisplay()` pretty-prints HTML for readability in HTML mode without changing the semantic content being saved.
   - The explicit **Format** button also removes attribute-free redundant `div` wrappers: empty containers, wrappers around block elements, and a sole wrapper inside a heading or another block container.
   - Divs with attributes, divs that separate text into lines, blank lines represented by `div > br`, and all markup inside `pre` or `code` are retained. Entering HTML mode alone does not run cleanup.
5. `toolbar.js` remains the public import surface. Selection and caret helpers live in `toolbar-selection.js`; `setupFormattingToolbar()` lives in `toolbar-setup.js`. Clear formatting, keyboard handling, small-text wrapping, and link insert/edit live in `toolbar-clear-format.js`, `toolbar-keyboard.js`, `toolbar-small-text.js`, and `toolbar-link.js`. The toolbar applies inline formatting, headings, lists, indentation classes, block structure changes, links, and utility insertions.
   - Todo-list formatting converts selected lines or an existing bullet list into todo items.
   - each todo receives a stable ID and creation timestamp in its saved HTML
   - clicking its square toggles an ISO completion timestamp and a human-readable completion label
   - completed items can be reopened by clicking the square again
   - todo metadata is kept in safe allowlisted attributes; real form inputs are not embedded in note content
   - on mobile layouts, typing a second consecutive space in rich-text prose replaces the two spaces with a full stop followed by one space
   - this shortcut is disabled in `pre` and `code` content and in HTML source mode
6. Smart paste examines pasted input before inserting it.
   - HTML is sanitized against a client allowlist
   - markdown-like text can be converted through the markdown import logic
   - unsafe tags, event handlers, inline styles, and unsafe links are removed
7. Insert helpers provide lightweight date and checkmark insertion at the current caret position.
8. PDF export builds a dedicated print document.
   - note content is sanitized for printable output
   - print-specific CSS styles headings, code, tables, blockquotes, and indentation classes
   - printing waits for images before calling `window.print()`

## Edge Cases/Failure Modes

- Desktop rich-text editing offers “Set column width…” and “Automatic width” when right-clicking a table `th`. Widths apply to the entire column through a `colgroup` with percentage-only `col[width]` attributes. Tables with merged cells, column spans, or unequal-length rows disable these actions. Header-cell menus take precedence over a heading menu inside that cell.
- Automatic columns divide the remaining space equally using fixed table layout. Custom percentages accept up to two decimals, must leave positive space for automatic columns, and must total exactly 100% if every column is custom. Removing the last custom width restores natural table layout. Legacy cell width hints do not override the column settings.
- Table edits replace only the table through `editor-transaction.js`, shared with heading/disclosure actions. A native history round-trip also finishes preceding typing before a table replacement so Safari keeps the two actions separately undoable. Native undo/redo restores a caret in the clicked header and feeds the regular autosave path. Dialog cancellation, invalid input, and stale note references do not change the draft. Width hints survive server sanitization, paste, preview, and print; arbitrary inline CSS stays disallowed.
- In rich-text edit mode, desktop users with a fine pointer can right-click any H1–H6 heading to choose H1–H4 or toggle its collapsible section. The current level is checked; the section action follows the toolbar's existing restrictions. Ordinary text, mobile layouts, coarse pointers, source mode, and read-only previews retain the browser menu. Actions target the clicked heading even when another range was selected.
- Context-menu heading changes replace only the clicked heading in a native editing transaction, preserving attributes and child markup, including headings inside closed summaries. Each change supports single-step undo/redo and calls the existing change tracker; native history input events also enter the normal autosave path. Choosing the current level does not create an edit.
- The desktop “Make heading section collapsible” action is enabled for a selection contained in an H1–H6 heading outside an existing disclosure, list item, or table. It retains the heading inside `summary` and includes subsequent content until the next heading of the same or higher level, or the end of the note. Existing disclosures are treated as complete blocks. New sections start collapsed; summary headings stay inline with the arrow in edit and view modes. Both toggle directions preserve the heading's position within the editor and ancestor scroll containers, plus the document scroll position; the browser clamps scrolling when a shortened note cannot retain the exact position.
- Inside a summary containing a heading, the same button is active and changes to “Remove collapsible section.” It unwraps that disclosure and its summary, retaining the heading, inline formatting, body, and nested disclosures. Headings in the disclosure body do not create nested sections.
- Both directions use a native editing transaction for single-step undo/redo. Temporary editable text anchors give replacement neutral boundaries, including inside summaries and around closed disclosures. A capture-phase input listener removes restored anchors before formatting and autosave inspect the content, identifying them by attributes because WebKit can recreate nodes during undo. Undo restores a collapsed caret in the heading. The editor overrides WebKit's default read-only summary style while read-only previews retain normal disclosure behavior.
- Transactions do not temporarily lock inserted blocks with `contenteditable="false"`: WebKit can duplicate those blocks and leave them read-only on undo. Replacement adds no transport `div` wrappers, and existing authored wrappers remain intact. Summary headings use an inline block so a heading containing its own `div` still sits beside the disclosure arrow, including when it is the first heading or follows an empty paragraph.
- After insertion, a synchronous native undo/redo round-trip seals the history item so WebKit does not group successive scripted replacements. The existing debounced change tracker reads the final HTML; headings, earlier typing, and section toggles remain separately undoable.
- Caret restoration retains a bounded cache of target DOM wrappers, cleared on note navigation. Weak references alone are insufficient in Safari: its garbage collector can release a detached JS wrapper while native undo still retains the underlying DOM node.

- When the editor becomes visually empty:
  - toolbar logic restores a safe default block structure so Enter and block commands keep working

- When HTML mode text is reformatted:
  - display formatting can differ from the saved string
  - the app must preserve the canonical raw HTML to avoid false change detection

- When pasted content contains unsupported tags:
  - unsupported tags are unwrapped or removed
  - forbidden tags such as `script`, `style`, `iframe`, `svg`, and form controls are stripped

- When code block classes are present:
  - only `language-*` classes survive client paste sanitization

- When Enter creates a new todo item:
  - duplicate metadata inherited from the preceding item is replaced with a new ID and creation timestamp
  - completion metadata is cleared for the new item

- When todo HTML is saved:
  - the server sanitizer only preserves the exact todo classes, metadata attributes, and non-editable checkbox semantics used by the editor

- When export content is empty:
  - PDF export stops early and alerts instead of generating a blank print document

## Related Files

- `/Users/maxbisschop/dev/www/notes2/public/js/editor.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/toolbar.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-selection.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-setup.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-clear-format.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-keyboard.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-small-text.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-link.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/collapsible-section.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/heading-context-menu.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/editor-transaction.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/table-column-width.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/table-width-values.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/insert.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/todos.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/smart-paste.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/markdown-import.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/pdf-export.js`
- `/Users/maxbisschop/dev/www/notes2/api/config.php`
- `/Users/maxbisschop/dev/www/notes2/api/sanitize.php`
