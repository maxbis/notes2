<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../api/handlers/put.php';
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$db = new mysqli(getenv('NOTES_TEST_SOCKET') ? 'localhost' : '127.0.0.1', getenv('NOTES_TEST_USER') ?: 'root',
    getenv('NOTES_TEST_PASSWORD') ?: '', getenv('NOTES_TEST_DB') ?: 'notes', 0, getenv('NOTES_TEST_SOCKET') ?: null);
$db->set_charset('utf8mb4');
$db->query("CREATE TEMPORARY TABLE fixture_moves LIKE notes");
$db->query("CREATE TEMPORARY TABLE notes LIKE fixture_moves");
$db->query('CREATE TEMPORARY TABLE fixture_move_versions LIKE note_versions');
$db->query('CREATE TEMPORARY TABLE note_versions LIKE fixture_move_versions');
$db->query('CREATE TEMPORARY TABLE fixture_move_tags LIKE note_tags');
$db->query('CREATE TEMPORARY TABLE note_tags LIKE fixture_move_tags');
$db->query("INSERT INTO notes (hash_id, title, content, is_pinned, is_published, public_token)
    VALUES ('test1', 'ROC.React.Lesson', 'Keep this', 1, 1, 'keep-token')");
function verifyMove(bool $ok): void {
    if (!$ok) throw new RuntimeException('Unexpected move result');
}
$read = fn() => $db->query('SELECT * FROM notes')->fetch_assoc();
$before = $read();
$move = ['hash_id' => 'test1', 'title' => 'Work.Lesson', 'expected_version' => 1];
[$status, $result] = move_note($db, $move);
verifyMove($status === 200 && $result['title'] === 'Work.Lesson' && (int)$result['version'] === 2);
verifyMove(move_note($db, $move)[0] === 409);
$move['expected_version'] = 2;
$move['title'] = str_repeat('ä', 121);
verifyMove(move_note($db, $move)[0] === 400);
$move['title'] = $before['title'];
verifyMove(move_note($db, $move)[0] === 200);
$after = $read();
verifyMove((int)$after['version'] === 3);
unset($before['version'], $before['updated_at'], $after['version'], $after['updated_at']);
verifyMove($before === $after);
echo "Move, conflict, length limit and undo passed.\n";
