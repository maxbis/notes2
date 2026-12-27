# Note Groups

## Purpose

Document how note titles encode a three-level name with `.` separators, how the sidebar renders those names as groups and subgroups, and how autocomplete, moves, and the groups API reuse the same split.

## Location

- Title splitting and move rewriting: `/Users/maxbisschop/dev/www/notes2/public/js/note-groups.js`
- Grouped sidebar rendering: `/Users/maxbisschop/dev/www/notes2/public/js/notes-list.js`
- Group rename coordination: `/Users/maxbisschop/dev/www/notes2/public/js/notes.js`
- Title autocomplete: `/Users/maxbisschop/dev/www/notes2/public/js/group-autocomplete.js`
- Drag, drop, and move menu: `/Users/maxbisschop/dev/www/notes2/public/js/note-moves.js`
- Desktop group rename menu: `/Users/maxbisschop/dev/www/notes2/public/js/note-rename.js`
- Shared folder and note context menus: `/Users/maxbisschop/dev/www/notes2/public/js/list-context-menu.js`
- Shared PHP title split and rename: `/Users/maxbisschop/dev/www/notes2/api/note_groups.php`
- Collection-wide group prefixes: `/Users/maxbisschop/dev/www/notes2/api/handlers/get.php`
- External group prefixing: `/Users/maxbisschop/dev/www/notes2/api/external_notes.php`
- Title-only move writes: `/Users/maxbisschop/dev/www/notes2/api/handlers/put.php`

## Inputs/Outputs

- Inputs:
  - stored note titles
  - Groups or All notes list-view choice
  - title-field typing for group and subgroup completion
  - drag-and-drop or **•••** move actions
  - desktop right-click on a group or subgroup name
  - `GET api.php?view=groups`
  - `PUT` with `rename_group`
- Outputs:
  - a parent group, optional subgroup, and remaining display title
  - nested collapsible sidebar groups
  - rewritten titles after a move or group rename
  - a `groups` array of one-level and two-level prefixes

## Flow/Behavior

1. The stored title is the only grouping key. There is no separate group column.
   - `splitTitle()` trims the title and looks for `.` separators.
   - The first separator creates the parent group. The second separator creates the subgroup. Later dots stay in the note title.
   - When the title has no usable first separator, the parent is `Other`.

2. The three-level cap is applied while splitting.
   - When the title is `ROC.Planning`, the parent is `ROC` and the display title is `Planning`.
   - When the title is `ROC.React.Les 1`, the parent is `ROC`, the subgroup is `React`, and the display title is `Les 1`.
   - When the title is `ROC.React.Lesson 1.2`, the display title stays `Lesson 1.2`.
   - When the title is `A.B.C.D`, only `A` and `B` become folders. The display title is `C.D`.

3. Two title patterns keep dots inside the display title.
   - When the second separator is a decimal point, with a digit on both sides, the title stays at the parent level. `ROC.Versie 2.0` stays under `ROC` with display title `Versie 2.0`.
   - When the remainder starts with `.`, that doubled separator starts a literal title. `ROC..Node.js` stays under `ROC` with display title `Node.js`.

4. The Groups view builds a nested tree from the currently loaded summaries.
   - Each note is placed with `splitTitle()`. The row shows only the remaining display title.
   - Group keys are case-insensitive, so `ROC` and `roc` share one folder. The first loaded spelling is the visible label.
   - Collapse state is stored in `localStorage` under `notes2.folderState`.
   - Subgroups render inside their parent and keep independent collapse state.
   - The All notes view shows the full stored title and does not nest folders.

5. Title autocomplete and the move menu share `loadGroups()` in `note-groups.js`. It calls `getGroups()` in the [browser API](../public/js/browser-api.md) and deduplicates trimmed paths case-insensitively while retaining the first spelling.
   - Typing a prefix before the first `.` suggests matching parent groups and inserts `Group.`.
   - Typing after `Group.` suggests matching subgroups of that parent and inserts `Group.Subgroup.`.
   - Completion stops once the caret is past the second separator, because that remainder is the note title.
   - Suggestions are case-insensitive and keep the first spelling returned for each path.

6. Moves rewrite the title and leave content unchanged.
   - Drag-and-drop works in Groups view on a fine pointer. The **•••** menu works on every layout.
   - On desktop, right-click a note in Groups or All notes view and choose **Move to…** to open the same searchable folder picker. It includes subgroups and `Other`, disables the current destination, and supports the same Undo action.
   - Note and folder context menus share styling and keyboard navigation. Escape, an outside click, scrolling, or resizing dismisses the menu.
   - The note context menu also offers **Pin / Unpin**, **Sharing…**, **Link**, **Export PDF…**, **Export Markdown…**, **Version history…**, and **Delete…**. Each action targets the clicked note without selecting it. Markdown appears directly below PDF; both exports include unsaved edits for the open note and use saved content for other notes. The existing inspector Actions section stays available.
   - `movedTitle()` keeps the current display title and replaces the group path.
   - Moving to `Other` stores the plain display title when that title contains no `.`.
   - When the destination is a top-level group and the display title still contains `.`, the rewritten title uses `..` so the dots stay in the title. Moving `ROC.React.Lesson 1.2` to `Travel` stores `Travel..Lesson 1.2`.
   - When the destination subgroup ends with a digit and the display title starts with a digit, the rewrite inserts `. ` so `Week1` plus `2` does not become the decimal `Week1.2`.
   - The write uses `PUT` with `move_note`, `hash_id`, `title`, and `expected_version`. Undo restores the previous title for ten seconds.

7. `GET api.php?view=groups` returns collection-wide prefixes without note titles.
   - Parent prefixes come from every title whose first `.` is not at the start.
   - Subgroup prefixes come from titles with at least two dots, excluding the decimal pattern.
   - Empty segments, leading-dot titles, and trailing-dot prefixes are dropped.
   - Prefixes keep their original spelling and sort by use count, then path.

8. Desktop Groups view can rename a group or subgroup.
   - Right-click the group header to open a menu with **Rename**.
   - The clicked header chooses the path, so **React** inside **ROC** renames `ROC.React`.
   - The new name must be a single segment without `.`, and `Other` cannot be renamed.
   - Renaming a parent updates notes in that group and in all of its subgroups.
   - Renaming a subgroup updates only that subgroup and keeps the parent name.
   - The server finds matching notes with the same split rules as `splitTitle()`, then rewrites each title with the move rules, including `..` for dotted display titles.
   - When the destination name already exists, the API returns `merge_required` until the client confirms the merge.
   - After a successful rename, collapse keys move to the new path and the list reloads. `applyGroupRename` updates consecutive title/version metadata for the active note without reloading its content. A locally edited title is preserved; an unchanged title input follows the renamed baseline. Unexplained version gaps show stale state and permit a guarded refresh only when clean.

9. The external write API stores the same title convention.
   - `group` may be one segment or `Parent.Subgroup`.
   - For any group other than `Other`, the stored title is `group`, then `. `, then the request title.
   - `Other` stores the request title unchanged.

## Edge Cases/Failure Modes

- When a title such as `Node.js` has no group prefix:
  - the first `.` is treated as a group separator
  - the sidebar shows group `Node` and display title `js`

- When a grouped title contains a non-decimal dot and does not use `..`:
  - `ROC.Node.js` becomes parent `ROC`, subgroup `Node`, and display title `js`
  - `ROC..Node.js` is the form that keeps `Node.js` as the display title

- When the title starts with `.` or the first segment is empty after trimming:
  - the note stays in `Other`
  - the groups API omits that prefix

- When `..` appears after a subgroup:
  - the doubled separator is not treated as an escape
  - `ROC.React..Node.js` keeps display title `.Node.js`

- When `..Node.js` is stored with no group prefix:
  - the leading separator is not an escape
  - the note stays in `Other` with display title `..Node.js`

- When a move reuses `splitTitle()` on a dotted display title that was already split:
  - moving `Node.js` to `ROC` stores `ROC.js`
  - moving `Node.js` to `Other` stores `js`
  - decimal titles are preserved because they remain in the display title before the rewrite

- When the external API receives group `ROC` and title `Node.js`:
  - the stored title is `ROC. Node.js`
  - the sidebar then reads subgroup `Node` and display title `js`
  - the API does not insert the `..` escape

- When only the first page of notes is loaded:
  - Groups view nests the loaded summaries
  - later pages can add rows to existing groups
  - autocomplete and the move menu still use the collection-wide `view=groups` list

- When local storage is unavailable:
  - collapse state and the list-view choice fail quietly
  - grouping itself still works from the titles

- When the layout is mobile or the pointer is coarse:
  - the group rename menu stays unavailable
  - notes can still be moved with **•••**

- When a rename would make any stored title longer than 120 characters:
  - the API rejects the whole rename
  - no titles in that group are changed

- When the open note belongs to the group being renamed and has unsaved edits:
  - the app saves first
  - the rename stops if that save does not finish

## Related Files

- `/Users/maxbisschop/dev/www/notes2/public/js/note-groups.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/notes.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/notes-list.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/group-autocomplete.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/note-moves.js`
- `/Users/maxbisschop/dev/www/notes2/public/js/note-rename.js`
- `/Users/maxbisschop/dev/www/notes2/api/note_groups.php`
- `/Users/maxbisschop/dev/www/notes2/public/js/state.js`
- `/Users/maxbisschop/dev/www/notes2/app.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/get.php`
- `/Users/maxbisschop/dev/www/notes2/api/handlers/put.php`
- `/Users/maxbisschop/dev/www/notes2/api/external_notes.php`
- `/Users/maxbisschop/dev/www/notes2/tests/subgroups.html`
- `/Users/maxbisschop/dev/www/notes2/tests/group-autocomplete.html`
- `/Users/maxbisschop/dev/www/notes2/tests/note-moves.html`
- `/Users/maxbisschop/dev/www/notes2/tests/group-rename.html`
- `/Users/maxbisschop/dev/www/notes2/tests/note_group_rename.php`
- `/Users/maxbisschop/dev/www/notes2/tests/notes_pagination.php`
- `/Users/maxbisschop/dev/www/notes2/docs/js/note-lifecycle.md`
- `/Users/maxbisschop/dev/www/notes2/docs/api/notes-api.md`
