# Create a note with the qool Notes API

Send a JSON object to `POST https://notes.qool.ovh/api/notes.php` over HTTPS. Authenticate with `Authorization: Bearer <API_TOKEN>`. No browser login or session cookie is required.

## Copy and run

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

## Request fields

The JSON body may contain only these fields. Its total size must stay within 128 KiB.

| Field | Required | Format |
| --- | --- | --- |
| `title` | Yes | Non-empty string, up to 120 characters including any group prefix. |
| `content_html` | Yes | Non-empty HTML string, up to 60,000 bytes. |
| `group` | No | Defaults to `Other`. Up to 40 characters. Start with a letter or digit. Subsequent characters may also include spaces, underscores and hyphens. |

For groups other than `Other`, the server adds the group and a period followed by a space to the stored title. For example, the request above creates **ROC. Project meeting**. Supply the title without that prefix.

## Response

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

## Errors

Read `error.code` and `error.message` in the JSON response when `ok` is false.

| HTTP status | What to check |
| --- | --- |
| 400 | HTTPS, JSON syntax, content type and field values |
| 401 | Bearer token and authorization header |
| 405 | Request method must be POST |
| 413 | Request or HTML size |
| 500 | Server configuration or internal error |

If the connection drops or times out, check whether the note exists before retrying. An automatic retry can create a duplicate.
