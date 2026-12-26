# Sharing And Links

## Purpose

Describe how public links, editable links, pinning, and the Default Published note are managed from the frontend.

## Location

- Top-level share and pin actions: `/Users/maxbisschop/dev/www/notes2/public/app.js`
- [Browser API](../public/js/browser-api.md) for pinning, sharing and public defaults
- URL helpers: `/Users/maxbisschop/dev/www/notes2/public/js/utils.js`
- Public rendering target: `/Users/maxbisschop/dev/www/notes2/public.php`

## Inputs/Outputs

- Inputs:
  - current selected note and dirty state
  - share, edit-link, and pin button clicks
  - clipboard API availability
- Outputs:
  - copied public links to `/public/?id=...`
  - copied editable links to `app.php?note=...`
  - pin state updates
  - Default Published note updates

## Flow/Behavior

1. Share actions require a real note.
   - if the draft is new and meaningful, the app saves it first
   - if the draft is empty, sharing is blocked with a user-facing message
2. Public links are built with `getPublicLink(publicToken)`.
3. Editable links are built with `getEditorLink(hashId)`.
4. When unsaved changes exist on an existing note:
   - the app saves first so the shared or editable link reflects the current visible content
5. If clipboard write succeeds:
   - the share dialog confirms the copied link
   - the sharing dialog exposes the Default Published controls
   - the default address can only be copied from the note that is currently Default Published
6. If clipboard write fails:
   - the app falls back to `window.prompt()` so the user can copy the URL manually
7. Pin actions call a dedicated `PUT` API branch. `applyPinState` applies pin metadata, preserves draft content, and advances the editor version only for a consecutive known change. Sharing/default responses use `applySharingState` and `applyPublicDefault`; deleted hashes cannot become the default through delayed responses.

## Edge Cases/Failure Modes

- When a note has not been created yet:
  - links cannot be generated until a save returns a `hash_id`

- When clipboard APIs are unavailable:
  - link generation still works through manual prompt fallback

- When the user changes the Default Published note:
  - only the default setting changes
  - the current note content itself is not modified
  - the previous Default Published note remains Published

- When the Default Published note is unpublished or deleted:
  - the default setting is cleared

- Sharing state uses three canonical user-facing labels:
  - `Private`
  - `Published`
  - `Default Published`

- When pin state changes:
  - the note version is bumped on the server, so pinning participates in freshness and conflict-aware flows

## Related Files

- `/Users/maxbisschop/dev/www/notes2/public/app.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/api.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/utils.js`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/put.php`
- `/Users/maxbisschop/dev/www/notes2/public.php`
