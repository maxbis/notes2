<?php
// GET request handler
// Note: database.php and error_handler.php are already loaded by api.php,
// but we require them here for safety in case this file is called directly

require_once __DIR__ . '/../browser_json.php';
if (!function_exists('getDBConnection') || !function_exists('fetch_assoc_from_stmt')) {
    require_once __DIR__ . '/../database.php';
}
if (!function_exists('get_setting')) {
    require_once __DIR__ . '/../settings_helper.php';
}
if (!function_exists('attach_tags_to_note')) {
    require_once __DIR__ . '/../tags_helper.php';
}
if (!function_exists('normalize_note_pinned')) {
    require_once __DIR__ . '/../pin_helper.php';
}

require_once __DIR__ . '/../note_read.php';

function handle_notes_list(mysqli $conn): void {
    $response = notes_read_list($conn, $_GET);
    $default = get_setting($conn, 'public_default_hash_id');
    $response['public_default_hash_id'] = $default !== null && $default !== '' ? $default : null;
    notes_send_json($response);
}

function notes_text_contains(string $haystack, string $needle): bool {
    if ($needle === '') return true;
    if (function_exists('mb_stripos')) return mb_stripos($haystack, $needle, 0, 'UTF-8') !== false;
    return stripos($haystack, $needle) !== false;
}

function notes_open_todos_from_note(array $note, string $query = ''): array {
    $html = (string)($note['content'] ?? '');
    if ($html === '' || stripos($html, 'todo-item') === false) return [];

    $document = new DOMDocument('1.0', 'UTF-8');
    $previousErrorMode = libxml_use_internal_errors(true);
    try {
        $loaded = $document->loadHTML(
            '<?xml encoding="UTF-8"><div id="notes-todo-root">' . $html . '</div>',
            LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD
        );
    } finally {
        libxml_clear_errors();
        libxml_use_internal_errors($previousErrorMode);
    }
    if (!$loaded) return [];

    $xpath = new DOMXPath($document);
    $items = $xpath->query(
        '//*[@id="notes-todo-root"]//li[contains(concat(" ", normalize-space(@class), " "), " todo-item ")]'
    );
    if ($items === false) return [];

    $title = (string)($note['title'] ?? '');
    $tags = is_array($note['tags'] ?? null) ? $note['tags'] : [];
    $noteMatches = notes_text_contains($title, $query)
        || array_filter($tags, static fn($tag) => notes_text_contains((string)$tag, $query));
    $openItems = [];
    foreach ($items as $index => $item) {
        if (!$item instanceof DOMElement) continue;
        $completedAt = trim($item->getAttribute('data-todo-completed-at'));
        $isCompleted = preg_match(
            '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/',
            $completedAt
        ) === 1;
        if ($isCompleted) continue;

        $text = preg_replace('/\s+/u', ' ', trim((string)$item->textContent)) ?? '';
        if ($text === '') continue;

        $openItems[] = [
            'text' => $text,
            'todo_id' => $item->getAttribute('data-todo-id') ?: null,
            'todo_index' => $index,
        ];
    }

    $openTodoCount = count($openItems);
    $results = [];
    foreach ($openItems as $openItem) {
        if (!$noteMatches && !notes_text_contains($openItem['text'], $query)) continue;

        $results[] = [
            'hash_id' => (string)($note['hash_id'] ?? ''),
            'title' => $title,
            'preview' => notes_list_truncate_text($openItem['text'], 180),
            'tags' => $tags,
            'updated_at' => $note['updated_at'] ?? null,
            'todo_id' => $openItem['todo_id'],
            'todo_index' => $openItem['todo_index'],
            'note_open_todo_count' => $openTodoCount,
            'is_todo' => true,
        ];
    }

    return $results;
}

function handle_open_todos(mysqli $conn): void {
    [$limit, $query] = notes_search_params(todos: true);

    $result = $conn->query("
        SELECT id, hash_id, title, content, updated_at
        FROM notes
        WHERE content LIKE '%todo-item%'
        ORDER BY updated_at DESC, id DESC
    ");
    if ($result === false) __notes_db_fail($conn, 'query: open todos');

    $notes = [];
    while ($row = $result->fetch_assoc()) $notes[] = $row;
    $notes = attach_tags_to_notes($conn, $notes);

    $todos = [];
    $hasMore = false;
    foreach ($notes as $note) {
        foreach (notes_open_todos_from_note($note, $query) as $todo) {
            if (count($todos) >= $limit) {
                $hasMore = true;
                break 2;
            }
            $todos[] = $todo;
        }
    }

    notes_send_json([
        'notes' => $todos,
        'has_more' => $hasMore,
        'query' => [
            'q' => $query,
            'limit' => $limit,
            'mode' => 'open_todos',
        ],
    ]);
}

function handle_available_tags(mysqli $conn): void {
    // The (note_id, tag) primary key guarantees one row per tagged note.
    $result = $conn->query("
        SELECT nt.tag, COUNT(*) AS note_count, MAX(n.updated_at) AS last_used
        FROM note_tags nt
        JOIN notes n ON n.id = nt.note_id
        GROUP BY nt.tag
        ORDER BY last_used DESC, note_count DESC, nt.tag
    ");
    if (!$result) __notes_db_fail($conn, 'query: available tags');

    $tags = [];
    while ($row = $result->fetch_assoc()) {
        $tags[] = [
            'tag' => $row['tag'],
            'count' => (int)$row['note_count'],
            'last_used' => $row['last_used'],
        ];
    }
    notes_send_json(['tags' => $tags]);
}

function notes_handle_get(mysqli $conn): void {
    if (($_GET['view'] ?? '') === 'history') {
        require_once __DIR__ . '/../note_history.php';
        $hashId = $_GET['hash_id'] ?? null;
        $versionId = isset($_GET['version_id'])
            ? filter_var($_GET['version_id'], FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) : null;
        if (!is_string($hashId) || trim($hashId) === '' || $versionId === false) {
            notes_send_json(['error' => 'Invalid history request'], 400);
            return;
        }
        [$status, $response] = notes_history_read($conn, $hashId, $versionId);
        header('Cache-Control: no-store');
        notes_send_json($response, $status);
        return;
    }
    if (isset($_GET['id'])) {
        // Get single note by hash_id
        $hash_id = $_GET['id'];
        if (!is_string($hash_id) || trim($hash_id) === '') {
            __notes_json_error(400, 'Invalid note ID');
        }
        $fields = isset($_GET['fields']) ? $_GET['fields'] : '';
        $note = normalize_note_sharing(notes_read_one($conn, $hash_id, $fields === 'version,updated_at'));
        notes_send_json($note ? $note : ['error' => 'Note not found']);
    } elseif (($_GET['view'] ?? '') === 'groups') {
        // Count parents across all their children. Match splitTitle's decimal
        // and empty segment rules without returning individual note titles.
        $result = $conn->query("SELECT BINARY prefix AS path, COUNT(*) AS uses_count FROM (
            SELECT TRIM(SUBSTRING_INDEX(title, '.', 1)) AS prefix
            FROM notes WHERE LOCATE('.', title) > 1
            UNION ALL
            SELECT CONCAT(TRIM(SUBSTRING_INDEX(title, '.', 1)), '.',
                TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(title, '.', 2), '.', -1)))
            FROM notes WHERE title LIKE '%.%.%'
                AND title NOT REGEXP '^[^.]+[.][^.]*[0-9][.][0-9]'
        ) paths WHERE prefix <> '' AND prefix NOT LIKE '.%' AND prefix NOT LIKE '%.'
        GROUP BY BINARY prefix ORDER BY uses_count DESC, path");
        if (!$result) __notes_db_fail($conn, 'select group prefixes');
        notes_send_json(['groups' => array_column($result->fetch_all(MYSQLI_ASSOC), 'path')]);
    } elseif (($_GET['view'] ?? '') === 'tags') {
        handle_available_tags($conn);
    } elseif (isset($_GET['view']) && $_GET['view'] === 'todos') {
        handle_open_todos($conn);
    } elseif (isset($_GET['view']) && $_GET['view'] === 'list') {
        handle_notes_list($conn);
    } else {
        if (!isset($_GET['view'])) {
            __notes_json_error(410, 'Full note list retired. Use ?view=list for summaries or ?id=... for one note.');
        }
        __notes_json_error(400, 'Unknown view. Use list, groups, tags, todos or history.');
    }
}

function handle_get(mysqli $conn): void {
    try {
        notes_handle_get($conn);
    } catch (InvalidArgumentException $e) {
        __notes_json_error(400, $e->getMessage());
    }
}
