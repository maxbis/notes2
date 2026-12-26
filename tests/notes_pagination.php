<?php
declare(strict_types=1);

// Run with PHP CLI against a local database with the Notes schema.
// All writes target connection-local temporary tables.
if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../api/handlers/get.php';
require_once __DIR__ . '/../api/sharing_helper.php';
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$db = new mysqli('127.0.0.1', getenv('NOTES_TEST_USER') ?: 'root',
    getenv('NOTES_TEST_PASSWORD') ?: '', getenv('NOTES_TEST_DB') ?: 'notes');
foreach (['notes', 'note_tags', 'settings'] as $table) {
    $db->query("CREATE TEMPORARY TABLE fixture_$table LIKE $table");
    $db->query("CREATE TEMPORARY TABLE $table LIKE fixture_$table");
}
$db->query("ALTER TABLE notes ADD INDEX IF NOT EXISTS idx_notes_list (is_pinned, updated_at, id)");
$db->set_charset('utf8mb4');
$db->query(file_get_contents(__DIR__ . '/../sql/002-note-previews.sql'));
for ($id = 1; $id <= 9; $id++) {
    $pin = (int)($id <= 3);
    $day = $id < 6 ? '02' : '01';
    $body = $id === 2 ? 'other' : 'text';
    $db->query("INSERT INTO notes (id, hash_id, title, content, updated_at, is_pinned)
        VALUES ($id, 'n$id', 'Test', '$body', '2026-01-$day 12:00:00', $pin)");
    if ($id % 2 === 0) $db->query("INSERT INTO note_tags (note_id, tag) VALUES ($id, 'even')");
}

function page(mysqli $db, array $params): array {
    $_GET = isset($params['id']) ? $params : $params + ['view' => 'list', 'limit' => '2'];
    ob_start();
    handle_get($db);
    return json_decode(ob_get_clean(), true, 512, JSON_THROW_ON_ERROR);
}

function checkPages(mysqli $db, array $filters, array $expected): void {
    do {
        $result = page($db, $filters);
        $batch = array_splice($expected, 0, 2);
        if (array_column($result['notes'], 'hash_id') !== $batch
            || $result['has_more'] !== (bool)$expected
            || !array_key_exists('next_cursor', $result)
            || ($result['next_cursor'] !== null) !== (bool)$expected
            || isset($result['notes'][0]['content'])) {
            throw new RuntimeException('Unexpected page or continuation');
        }
        $filters['cursor'] = $result['next_cursor'];
    } while ($expected);
}

$single = page($db, ['id' => 'n2']);
$freshness = page($db, ['id' => 'n2', 'fields' => 'version,updated_at']);
$todos = page($db, ['view' => 'todos']);
if (($single['content'] ?? null) !== 'other' || isset($single['notes'])
    || !isset($freshness['version'], $freshness['updated_at']) || isset($freshness['content'])
    || ($todos['notes'] ?? null) !== []) {
    throw new RuntimeException('Unexpected single-note, freshness or todo response');
}
checkPages($db, [], ['n3','n2','n1','n5','n4','n9','n8','n7','n6']);
checkPages($db, ['tags' => ['even']], ['n2','n4','n8','n6']);
checkPages($db, ['tags' => ['even'], 'q' => 'text'], ['n4','n8','n6']);
checkPages($db, ['q' => 'absent'], []);
function checkTags(mysqli $db, array $expected): void {
    // Sidebar counts must ignore note-list filters and pagination.
    $_GET = ['view' => 'tags', 'limit' => '1', 'q' => 'absent', 'tags' => ['absent']];
    ob_start();
    handle_get($db);
    $response = json_decode(ob_get_clean(), true, 512, JSON_THROW_ON_ERROR);
    if ($response !== ['tags' => $expected]) {
        throw new RuntimeException('Unexpected collection-wide tags');
    }
}

$db->query("INSERT INTO note_tags (note_id, tag) VALUES (9, 'later')");
$even = ['tag' => 'even', 'count' => 4, 'last_used' => '2026-01-02 12:00:00'];
$later = ['tag' => 'later', 'count' => 1, 'last_used' => '2026-01-01 12:00:00'];
checkTags($db, [$even, $later]);
$first = page($db, []);
$db->query('DELETE FROM notes WHERE id = 2');
checkPages($db, ['cursor' => $first['next_cursor']], ['n1','n5','n4','n9','n8','n7','n6']);
$even['count']--;
checkTags($db, [$even, $later]);
$db->query("DELETE FROM note_tags WHERE tag = 'later'");
checkTags($db, [$even]);
$db->query("DELETE FROM note_tags");
checkTags($db, []);
$db->query("UPDATE notes SET title = CASE id
    WHEN 1 THEN ' ROC .One' WHEN 3 THEN 'ROC.Two.more' WHEN 4 THEN 'roc.Three'
    WHEN 5 THEN '.Hidden' WHEN 6 THEN '   .Empty' WHEN 7 THEN 'Café.Menu'
    WHEN 8 THEN 'Cafe.Menu' WHEN 9 THEN 'ROC.Version 2.0' ELSE 'Ungrouped' END");
if (page($db, ['view' => 'groups'])['groups'] !== ['ROC', 'Cafe', 'Café', 'ROC.Two', 'roc']) {
    throw new RuntimeException('Unexpected collection-wide group prefixes');
}
echo "Pagination, tag and group checks passed.\n";
