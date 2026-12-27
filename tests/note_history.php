<?php
declare(strict_types=1);

// Uses only a temporary database on the disposable NOTES_TEST_SOCKET instance.
if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../api/config.php';
require_once __DIR__ . '/../api/note_create.php';
require_once __DIR__ . '/../api/handlers/put.php';

function history_verify(bool $ok, string $message): void {
    if (!$ok) throw new RuntimeException($message);
    fwrite(STDOUT, "PASS: $message\n");
}

function history_put(mysqli $db, array $data): array {
    ob_start();
    try {
        update_note_content($db, $data);
        return [http_response_code(), json_decode(ob_get_contents(), true, 512, JSON_THROW_ON_ERROR)];
    } finally {
        ob_end_clean();
    }
}

$socket = getenv('NOTES_TEST_SOCKET');
if (!$socket || !str_starts_with($socket, '/')) throw new RuntimeException('Set NOTES_TEST_SOCKET to an absolute disposable MariaDB socket path.');
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$db = new mysqli('localhost', 'root', '', '', 0, $socket);
$db->set_charset('utf8mb4');
$database = 'notes_history_test_' . bin2hex(random_bytes(6));
$db->query("CREATE DATABASE `$database`");
$db->select_db($database);

try {
    $db->multi_query(file_get_contents(__DIR__ . '/../schema.sql'));
    while ($db->more_results()) $db->next_result();
    // Fixed server clock makes the one-hour boundary deterministic.
    $clock = 1800000000;
    $db->query("SET timestamp = $clock");
    $note = create_note($db, ['title' => 'Before', 'content' => '<p>Before</p>', 'tags' => ['old']]);
    $hashId = $note['hash_id'];
    $id = (int) $note['id'];
    $save = ['hash_id' => $hashId, 'expected_version' => 1, 'title' => 'After', 'content' => '<p>After</p>', 'tags' => ['new']];
    $versions = fn() => notes_history_read($db, $hashId)[1]['versions'];
    history_verify($versions() === [], 'new notes start without redundant history');
    [$status, $updated] = history_put($db, $save);
    $first = $versions()[0];
    $snapshot = notes_history_read($db, $hashId, (int) $first['id'])[1];
    history_verify($status === 200 && count($versions()) === 1 && $snapshot['title'] === 'Before'
        && $snapshot['content'] === '<p>Before</p>' && $snapshot['tags'] === ['old']
        && (int) $snapshot['source_version'] === 1, 'first edit captures the original title, content, tags and source version');

    $db->query('SET timestamp = ' . ($clock + 3599));
    $save = array_replace($save, ['expected_version' => 2, 'title' => 'Within hour']);
    history_put($db, $save);
    history_verify(count($versions()) === 1, 'autosaves within 3599 seconds do not create a checkpoint');
    $db->query('SET timestamp = ' . ($clock + 3600));
    $save = array_replace($save, ['expected_version' => 3, 'title' => 'Hour boundary']);
    history_put($db, $save);
    history_verify(count($versions()) === 2 && $versions()[0]['title'] === 'Within hour', 'exactly one hour captures the state before the update');

    $db->query('SET timestamp = ' . ($clock + 7200));
    $save = array_replace($save, ['expected_version' => 4]);
    history_put($db, $save);
    history_verify(count($versions()) === 2, 'unchanged content does not create history even after an hour');
    $save = array_replace($save, ['expected_version' => 5, 'tags' => ['tags only']]);
    history_put($db, $save);
    history_verify(count($versions()) === 3 && notes_history_read($db, $hashId, (int) $versions()[0]['id'])[1]['tags'] === ['new'], 'tag-only edits preserve the old tags');

    $db->query('SET timestamp = ' . ($clock + 10800));
    $beforeConflict = $versions();
    [$status] = history_put($db, array_replace($save, ['expected_version' => 1, 'title' => 'Stale']));
    history_verify($status === 409 && $versions() === $beforeConflict, 'conflicting saves leave history untouched');
    [$status] = move_note($db, ['hash_id' => $hashId, 'expected_version' => 6, 'title' => 'Work.Moved']);
    history_verify($status === 200 && count($versions()) === 4 && $versions()[0]['title'] === 'Hour boundary', 'moving a note captures its original full title');
    $db->query('SET timestamp = ' . ($clock + 14400));
    [$status] = rename_note_group($db, ['path' => 'Work', 'name' => 'Home']);
    history_verify($status === 200 && count($versions()) === 5 && $versions()[0]['title'] === 'Work.Moved', 'group rename also creates eligible checkpoints');

    $other = create_note($db, ['title' => 'Other', 'content' => 'Other']);
    history_verify(notes_history_read($db, $other['hash_id'], (int) $first['id'])[0] === 404, 'snapshots cannot be retrieved through a different note');
    history_verify(notes_history_restore($db, ['hash_id' => $other['hash_id'], 'version_id' => (int) $first['id'], 'expected_version' => 1])[0] === 404,
        'snapshots cannot be restored to another note');
    history_verify(notes_history_restore($db, ['hash_id' => $hashId, 'version_id' => (int) $first['id'], 'expected_version' => 1])[0] === 409,
        'restore rejects a stale expected version');
    history_verify(notes_history_restore($db, ['hash_id' => $hashId, 'version_id' => 'bad', 'expected_version' => 8])[0] === 400,
        'restore validates its request');

    $db->query("UPDATE notes SET is_pinned = 1, is_published = 1, public_token = 'keep-token' WHERE id = $id");
    $restored = ['hash_id' => $hashId, 'version_id' => (int) $first['id'], 'expected_version' => 8];
    [$status, $fresh] = notes_history_restore($db, $restored);
    history_verify($status === 200 && $fresh['title'] === 'Before' && $fresh['content'] === '<p>Before</p>' && $fresh['tags'] === ['old']
        && (int) $fresh['version'] === 9 && $fresh['preview'] === 'Before', 'restore replaces title, content, tags and preview and advances the live version');
    history_verify((int) $fresh['is_pinned'] === 1 && (int) $fresh['is_published'] === 1 && $fresh['public_token'] === 'keep-token', 'restore preserves pin and sharing settings');
    history_verify(count($versions()) === 5 && $versions()[0]['title'] === 'Home.Moved'
        && notes_history_read($db, $hashId, (int) $first['id'])[0] === 404, 'restore captures a safety checkpoint immediately and prunes to five, even when restoring the oldest entry');
    $undoId = (int) $versions()[0]['id'];
    [$status, $undone] = notes_history_restore($db, ['hash_id' => $hashId, 'version_id' => $undoId, 'expected_version' => 9]);
    history_verify($status === 200 && $undone['title'] === 'Home.Moved' && $undone['tags'] === ['tags only'], 'the safety checkpoint can undo a restore');

    for ($hour = 5; $hour <= 10; $hour++) {
        $db->query('SET timestamp = ' . ($clock + $hour * 3600));
        history_put($db, ['hash_id' => $hashId, 'expected_version' => $hour + 5, 'title' => "Hour $hour", 'content' => "<p>$hour</p>"]);
    }
    history_verify(count($versions()) === 5 && $versions()[0]['title'] === 'Hour 9' && $versions()[4]['title'] === 'Hour 5', 'ordinary hourly saves prune only the oldest checkpoints');
    history_verify(notes_history_read($db, $other['hash_id'])[1]['versions'] === [], 'retention and timing are independent per note');

    // Make history eligible and inject a late failure after snapshot/pruning.
    $db->query('SET timestamp = ' . ($clock + 11 * 3600));
    $db->query("CREATE TRIGGER reject_history_tag BEFORE INSERT ON note_tags FOR EACH ROW
        BEGIN IF NEW.tag = 'reject-me' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Injected failure'; END IF; END");
    $beforeVersions = $db->query('SELECT * FROM note_versions ORDER BY id')->fetch_all(MYSQLI_ASSOC);
    $beforeNote = $db->query("SELECT * FROM notes WHERE id = $id")->fetch_assoc();
    try {
        history_put($db, ['hash_id' => $hashId, 'expected_version' => 16, 'title' => 'Failed', 'tags' => ['reject-me']]);
        throw new RuntimeException('Expected an injected tag failure');
    } catch (mysqli_sql_exception $e) {
        if ($e->getCode() !== 1644) throw $e;
    }
    history_verify($db->query('SELECT * FROM note_versions ORDER BY id')->fetch_all(MYSQLI_ASSOC) === $beforeVersions
        && $db->query("SELECT * FROM notes WHERE id = $id")->fetch_assoc() === $beforeNote, 'failed saves roll back checkpoint creation, pruning and note changes together');
    $db->query('DROP TRIGGER reject_history_tag');

    $restoreFixture = create_note($db, ['title' => 'Restore rollback', 'content' => '<p>Snapshot</p>', 'tags' => ['reject-restore']]);
    history_put($db, ['hash_id' => $restoreFixture['hash_id'], 'expected_version' => 1, 'title' => 'Live', 'content' => '<p>Live</p>', 'tags' => ['safe']]);
    $restoreTarget = (int) notes_history_read($db, $restoreFixture['hash_id'])[1]['versions'][0]['id'];
    $db->query("CREATE TRIGGER reject_restore_tag BEFORE INSERT ON note_tags FOR EACH ROW
        BEGIN IF NEW.tag = 'reject-restore' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Injected restore failure'; END IF; END");
    $beforeVersions = $db->query('SELECT * FROM note_versions ORDER BY id')->fetch_all(MYSQLI_ASSOC);
    try {
        notes_history_restore($db, ['hash_id' => $restoreFixture['hash_id'], 'expected_version' => 2, 'version_id' => $restoreTarget]);
        throw new RuntimeException('Expected an injected restore failure');
    } catch (mysqli_sql_exception $e) {
        if ($e->getCode() !== 1644) throw $e;
    }
    $restoreState = $db->query('SELECT title, content, version FROM notes WHERE id = ' . (int) $restoreFixture['id'])->fetch_assoc();
    history_verify($restoreState['title'] === 'Live' && $restoreState['content'] === '<p>Live</p>' && (int) $restoreState['version'] === 2
        && load_note_tags_for_note_id($db, (int) $restoreFixture['id']) === ['safe']
        && $db->query('SELECT * FROM note_versions ORDER BY id')->fetch_all(MYSQLI_ASSOC) === $beforeVersions,
        'failed restores roll back the safety checkpoint, content, version and tag replacement');
    $db->query('DROP TRIGGER reject_restore_tag');
    $db->query('DELETE FROM notes WHERE id = ' . (int) $restoreFixture['id']);

    $db->query("DELETE FROM notes WHERE id = $id");
    history_verify($db->query('SELECT COUNT(*) FROM note_versions')->fetch_row()[0] == 0, 'deleting a note cascades its history');
    history_verify(notes_history_read($db, $hashId)[0] === 404, 'history of a deleted note returns not found');
} finally {
    $db->query("DROP DATABASE `$database`");
    $db->close();
}
