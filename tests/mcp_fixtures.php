<?php
declare(strict_types=1);
// Used only inside the disposable app copy by run_mcp_tests.py.
if (PHP_SAPI !== 'cli' || getenv('NOTES_MCP_FIXTURE_RUN') !== '1') exit(2);
require dirname(__DIR__) . '/config.php';
require dirname(__DIR__) . '/api/database.php';
$db = getDBConnection();
$db->multi_query(file_get_contents(dirname(__DIR__) . '/schema.sql'));
do { if ($result = $db->store_result()) $result->free(); } while ($db->more_results() && $db->next_result());
$stmt = $db->prepare('INSERT INTO notes (hash_id,title,content,is_pinned,updated_at) VALUES (?,?,?,?,?)');
foreach ([
    ['A', 'ROC. Alpha planning', '<h2>Alpha</h2><p>needle &amp; readable</p>', 1, '2026-01-03 12:00:00'],
    ['B', 'ROC. Beta planning', '<p>needle second</p>', 0, '2026-01-02 12:00:00'],
    ['C', 'Other', '<p>other content</p>', 0, '2026-01-01 12:00:00'],
] as [$letter, $title, $content, $pin, $updated]) {
    $id = str_repeat($letter, 22);
    $stmt->bind_param('sssis', $id, $title, $content, $pin, $updated);
    $stmt->execute();
}
$db->query("INSERT INTO note_tags (note_id,tag) VALUES (1,'work'),(1,'project'),(2,'work'),(3,'other')");
$db->close();
