<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../api/handlers/put.php';
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$db = new mysqli(getenv('NOTES_TEST_SOCKET') ? 'localhost' : '127.0.0.1', getenv('NOTES_TEST_USER') ?: 'root',
    getenv('NOTES_TEST_PASSWORD') ?: '', getenv('NOTES_TEST_DB') ?: 'notes', 0, getenv('NOTES_TEST_SOCKET') ?: null);
$db->set_charset('utf8mb4');
$db->query('CREATE TEMPORARY TABLE fixture_rename LIKE notes');
$db->query('CREATE TEMPORARY TABLE notes LIKE fixture_rename');
$db->query('CREATE TEMPORARY TABLE fixture_rename_versions LIKE note_versions');
$db->query('CREATE TEMPORARY TABLE note_versions LIKE fixture_rename_versions');
$db->query('CREATE TEMPORARY TABLE fixture_rename_tags LIKE note_tags');
$db->query('CREATE TEMPORARY TABLE note_tags LIKE fixture_rename_tags');

function verifyRename(bool $ok): void {
    if (!$ok) throw new RuntimeException('Unexpected group rename result');
}

function titles(mysqli $db): array {
    $rows = $db->query('SELECT hash_id, title, version FROM notes ORDER BY hash_id')->fetch_all(MYSQLI_ASSOC);
    $out = [];
    foreach ($rows as $row) $out[$row['hash_id']] = $row['title'];
    return $out;
}

$db->query("INSERT INTO notes (hash_id, title, content) VALUES
    ('n1', 'ROC.Planning', 'a'),
    ('n2', 'ROC.React.Lesson 1.2', 'b'),
    ('n3', 'ROC.Version 2.0', 'c'),
    ('n4', 'ROC..Node.js', 'd'),
    ('n5', 'Work.Plan', 'e'),
    ('n6', 'Plain', 'f')");

verifyRename(notes_split_title('ROC.React.Lesson 1.2') === [
    'parent' => 'ROC', 'child' => 'React', 'title' => 'Lesson 1.2'
]);
verifyRename(notes_group_path('ROC.Version 2.0') === 'ROC');
verifyRename(notes_group_path('ROC..Node.js') === 'ROC');

[$status] = rename_note_group($db, ['path' => 'ROC', 'name' => 'ROC.Bad']);
verifyRename($status === 400);
[$status] = rename_note_group($db, ['path' => 'Other', 'name' => 'Inbox']);
verifyRename($status === 400);
[$status] = rename_note_group($db, ['path' => 'Missing', 'name' => 'School']);
verifyRename($status === 404);

[$status, $result] = rename_note_group($db, ['path' => 'ROC.React', 'name' => 'Frontend']);
verifyRename($status === 200 && $result['note_count'] === 1);
verifyRename(titles($db)['n2'] === 'ROC.Frontend.Lesson 1.2');
verifyRename(titles($db)['n1'] === 'ROC.Planning');

[$status, $result] = rename_note_group($db, ['path' => 'roc', 'name' => 'School']);
verifyRename($status === 200 && $result['note_count'] === 4);
$after = titles($db);
verifyRename($after['n1'] === 'School.Planning');
verifyRename($after['n2'] === 'School.Frontend.Lesson 1.2');
verifyRename($after['n3'] === 'School..Version 2.0');
verifyRename($after['n4'] === 'School..Node.js');
verifyRename($after['n5'] === 'Work.Plan');
verifyRename($after['n6'] === 'Plain');

[$status, $result] = rename_note_group($db, ['path' => 'School', 'name' => 'Work']);
verifyRename($status === 409 && ($result['error'] ?? '') === 'merge_required');
verifyRename(($result['note_count'] ?? 0) === 4 && ($result['destination_count'] ?? 0) === 1);
verifyRename(titles($db)['n1'] === 'School.Planning');

[$status, $result] = rename_note_group($db, ['path' => 'School', 'name' => 'Work', 'confirm_merge' => true]);
verifyRename($status === 200 && $result['note_count'] === 4);
$merged = titles($db);
verifyRename($merged['n1'] === 'Work.Planning');
verifyRename($merged['n5'] === 'Work.Plan');

$db->query("UPDATE notes SET title = CONCAT('Work.', REPEAT('x', 115)) WHERE hash_id = 'n1'");
[$status] = rename_note_group($db, ['path' => 'Work', 'name' => 'Workshop']);
verifyRename($status === 400);
verifyRename(str_starts_with(titles($db)['n1'], 'Work.'));

echo "Group rename, merge, split rules and length limit passed.\n";
