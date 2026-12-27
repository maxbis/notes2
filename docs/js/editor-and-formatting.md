# Editor And Formatting

## Purpose

Explain how the note editor manages rich-text content, HTML mode, formatting controls, smart paste handling, and export-oriented content normalization.

## Location

- Editor HTML mode and serialization: `/Users/maxbisschop/dev/www/notes2/public/js/editor.js`
- Toolbar public entrypoint: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar.js`
- Toolbar selection, caret, and editor-state helpers: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-selection.js`
- Formatting toolbar setup, commands, and keyboard UX: `/Users/maxbisschop/dev/www/notes2/public/js/toolbar-setup.js`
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
5. `toolbar.js` remains the public import surface. Selection and caret helpers live in `toolbar-selection.js`; `setupFormattingToolbar()` lives in `toolbar-setup.js`. The toolbar applies inline formatting, headings, lists, indentation classes, block structure changes, links, and utility insertions.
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

- The desktop “Make heading section collapsible” action is enabled for a selection contained in an H1–H6 heading outside an existing disclosure, list item, or table. It retains the heading inside `summary` and includes subsequent content until the next heading of the same or higher level, or the end of the note. Existing disclosures are treated as complete blocks. New sections start expanded; summary headings stay inline with the arrow in edit and view modes.
- Inside a summary containing a heading, the same button is active and changes to “Remove collapsible section.” It unwraps that disclosure and its summary, retaining the heading, inline formatting, body, and nested disclosures. Headings in the disclosure body do not create nested sections.
- Both directions use a native editing transaction for single-step undo/redo. A temporary inline text anchor lets replacement begin outside the browser's native summary editing restrictions; it is removed from live content, including when undo restores it. The editor overrides WebKit's default read-only summary style while read-only previews retain normal disclosure behavior.
- Replacement inserts each top-level block atomically and restores its attributes immediately, so toggling adds no transport `div` wrappers. Existing authored wrappers remain intact. Summary headings use an inline block so a heading containing its own `div` still sits beside the disclosure arrow, including when it is the first heading or follows an empty paragraph.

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
- `/Users/maxbisschop/dev/www/notes2/public/js/insert.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/todos.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/smart-paste.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/markdown-import.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/pdf-export.js`
- `/Users/maxbisschop/dev/www/notes2/api/config.php`
- `/Users/maxbisschop/dev/www/notes2/api/sanitize.php`
