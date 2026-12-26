# Create a note with the qool Notes API

## Purpose

Describe how a trusted server-to-server client creates one note through the secured write API, including the dotted group prefix stored in the title.

## Location

- Public HTTPS entrypoint: `POST https://notes.qool.ovh/api/notes.php`
- External write API implementation: `/Users/maxbisschop/dev/www/notes2/api/external_notes.php`
- Shared note creation: `/Users/maxbisschop/dev/www/notes2/api/note_create.php`
- Title grouping rules: `/Users/maxbisschop/dev/www/notes2/docs/js/note-groups.md`

## Inputs/Outputs

- Inputs:
  - JSON body with `title`, `content_html`, and optional `group`
  - `Authorization: Bearer` token from `NOTES_API_TOKEN`
- Outputs:
  - `201` with `ok: true`, note ID, request title, group, and editor URL
  - `400`, `401`, `405`, `413`, or `500` with `ok: false`

## Flow/Behavior

Send a JSON object to `POST https://notes.qool.ovh/api/notes.php` over HTTPS. Authenticate with `Authorization: Bearer <API_TOKEN>`. No browser login or session cookie is required.

### Copy and run

Provide the API token through the `NOTES_API_TOKEN` environment variable using your secret manager. Keep the token out of chat, URLs, logs and source files.

Edit the JSON below before running the command in Bash or Zsh. **Each successful request creates a new note.**

```bash
curl --silent --show-error --request POST 'https://notes.qool.ovh/api/notes.php' \
  --header @- \
  --header 'Content-Type: application/json' \
  --header 'Accept: application/json' \
  --write-out '\nHTTP %{http_code}\n' \
  --data-raw '{
    "title": "Project meeting",
    "content_html": "<h2>Next steps</h2><p>Schedule a follow-up.</p>",
    "group": "ROC"
  }' <<HEADERS
Authorization: Bearer ${NOTES_API_TOKEN:?Set NOTES_API_TOKEN first}
HEADERS
```

### Request fields

The JSON body may contain only these fields. Its total size must stay within 128 KiB.

- `title` is required. It must be a non-empty string, up to 120 characters including any group prefix.
- `content_html` is required. It must be a non-empty HTML string, up to 60,000 bytes.
- `group` is optional and defaults to `Other`. It may be up to 40 characters. It must start with a letter or digit. Later characters may also include spaces, underscores, and hyphens. One optional `.` may introduce a subgroup, for example `ROC.React`.

For groups other than `Other`, the server adds the group and a period followed by a space to the stored title. The request above creates stored title **ROC. Project meeting**. Supply the title without that prefix. `"group": "ROC.React"` stores **ROC.React. Project meeting**.

The web interface later splits that stored title on `.` into at most three levels: group, optional subgroup, and display title. Decimal points stay in the display title. A doubled separator such as `ROC..Node.js` keeps the remaining dots in the display title. Follow [note groups](../js/note-groups.md) for the full split.

### Response

Confirm both HTTP `201 Created` and `"ok": true`. Use `note.url` to open the note in the editor.

```json
{
  "ok": true,
  "note": {
    "id": "AbCdEf0123456789GhIjKl",
    "title": "Project meeting",
    "group": "ROC",
    "url": "https://notes.qool.ovh/app.php?note=AbCdEf0123456789GhIjKl"
  }
}
```

## Edge Cases/Failure Modes

- When `group` is omitted or `Other`:
  - the stored title is the request title
  - a request title such as `Node.js` is later read as group `Node` and display title `js`

- When `group` is `ROC` and `title` is `Node.js`:
  - the stored title is `ROC. Node.js`
  - the sidebar then reads subgroup `Node` and display title `js`
  - the API does not insert the `..` escape used by browser moves

- When `group` contains unsupported characters, more than one subgroup separator, or more than 40 characters:
  - the API returns `400` with `validation_error`

- When the combined group prefix and title exceed 120 characters:
  - the API returns `400` with `validation_error`

- When the response has `ok` false:
  - read `error.code` and `error.message`
  - `400` means HTTPS, JSON syntax, content type, or field values need checking
  - `401` means the Bearer token is missing or invalid
  - `405` means the method must be POST
  - `413` means the request or HTML body is too large
  - `500` means a server or configuration failure

- When the connection drops or times out:
  - check whether the note exists before retrying
  - an automatic retry can create a duplicate

## Related Files

- `/Users/maxbisschop/dev/www/notes2/api/external_notes.php`
- `/Users/maxbisschop/dev/www/notes2/api/note_create.php`
- `/Users/maxbisschop/dev/www/notes2/public/api/notes.php`
- `/Users/maxbisschop/dev/www/notes2/docs/js/note-groups.md`
- `/Users/maxbisschop/dev/www/notes2/docs/api/notes-api.md`
- `/Users/maxbisschop/dev/www/notes2/tests/api_notes_integration.php`
