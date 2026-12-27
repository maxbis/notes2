# Import And Export

## Purpose

Document how notes are imported from Markdown and exported as Markdown or through the browser print-to-PDF flow.

## Location

- Markdown import flow: `/Users/maxbisschop/dev/www/notes2/public/js/markdown-import.js`
- PDF export flow: `/Users/maxbisschop/dev/www/notes2/public/js/pdf-export.js`
- Markdown export flow: `/Users/maxbisschop/dev/www/notes2/public/js/markdown-export.js`
- App-level wiring: `/Users/maxbisschop/dev/www/notes2/public/app.js`

## Inputs/Outputs

- Inputs:
  - local `.md`, `.markdown`, and `.txt` files selected through the hidden file input
  - current editor HTML and title during export
- Outputs:
  - newly created notes from imported Markdown content
  - printable HTML opened in a print frame for PDF generation
  - a UTF-8 `.md` download named after the current note title (unsafe filename characters are replaced)

## Flow/Behavior

1. The import button opens a hidden file input restricted to markdown-like file types.
2. When a file is selected:
   - the current dirty note is saved first when needed; import stops before creation if saving fails or newer unsaved edits remain
   - the file content is read as text
   - Markdown is converted to HTML with `marked`
   - the imported note title defaults to the file basename
   - the frontend creates a new note through `POST`
   - notes are reloaded and the imported note is selected
3. The import flow detects obviously empty files and rejects them.
4. Export reads the current editor HTML and builds a dedicated print document.
5. The printable document applies export-specific styling for headings, tables, blockquotes, code, and indentation classes.
6. The export flow waits for images to load before invoking `window.print()`.
7. Export Markdown is available beside PDF in the footer and inspector, and in the mobile actions menu. It reads the current title and editor HTML, including unsaved edits in rich text or HTML mode, without saving the note.
8. Markdown conversion supports headings, emphasis, strikethrough, lists, task checkboxes, blockquotes, fenced code, links, images, and tables. Editor controls are omitted. Relative URLs become absolute URLs; image files are referenced rather than bundled. Custom visual styling is omitted, and the first table row becomes the Markdown header.
9. The note right-click menu includes Export Markdown directly below Export PDF. It exports the clicked note without selecting it: the open note uses the current editor title and unsaved content, while another note is read from the server and exports its saved title and content. Read failures show an error without downloading a different note or changing the open draft.

## Edge Cases/Failure Modes

- When the Markdown parser is unavailable:
  - import fails with a user-visible error

- When the selected file is empty:
  - import stops before note creation

- When the converted HTML has no meaningful content:
  - import fails rather than creating a blank note

- When the current note has no exportable content:
  - export stops and alerts the user

## Related Files

- `/Users/maxbisschop/dev/www/notes2/public/js/markdown-import.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/pdf-export.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/markdown-export.js`
- `/Users/maxbisschop/dev/www/notes2/tests/markdown-export.html`
- `/Users/maxbisschop/dev/www/notes2/public/app.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/editor.js`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/post.php`
