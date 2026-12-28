<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../api/config.php';
require_once __DIR__ . '/../api/note_create.php';
require_once __DIR__ . '/../api/handlers/get.php';
require_once __DIR__ . '/../api/handlers/put.php';
require_once __DIR__ . '/../scripts/backfill-note-previews.php';

function verify_preview(bool $ok, string $test): void {
    if (!$ok) throw new RuntimeException($test);
    fwrite(STDOUT, "PASS: $test\n");
}

function preview_list(mysqli $db, array $params = []): array {
    $_GET = $params + ['view' => 'list'];
    ob_start();
    handle_get($db);
    return json_decode(ob_get_clean(), true, 512, JSON_THROW_ON_ERROR)['notes'];
}

function save_preview_fixture(mysqli $db, array $data): array {
    ob_start();
    update_note_content($db, $data);
    return json_decode(ob_get_clean(), true, 512, JSON_THROW_ON_ERROR);
}

verify_preview(notes_list_preview('<p>A &amp; B</p><p>C&nbsp; D</p>') === 'A & B C D', 'Block spacing and entities');
verify_preview(notes_list_preview(str_repeat('🌿', 161)) === str_repeat('🌿', 160) . '…', 'UTF-8 truncation');
verify_preview(notes_list_preview(str_repeat('a', 160)) === str_repeat('a', 160), 'Exact length');

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$db = new mysqli('127.0.0.1', getenv('NOTES_TEST_USER') ?: 'root',
    getenv('NOTES_TEST_PASSWORD') ?: '', getenv('NOTES_TEST_DB') ?: 'notes');
$db->set_charset('utf8mb4');
// Shadow the application's tables for this connection only.
foreach (['notes', 'note_tags', 'settings', 'note_versions'] as $table) {
    $db->query("CREATE TEMPORARY TABLE fixture_$table LIKE $table");
    $db->query("CREATE TEMPORARY TABLE $table LIKE fixture_$table");
}
$migration = file_get_contents(__DIR__ . '/../sql/002-note-previews.sql');
$db->query($migration);
$db->query($migration);
$legacy = '<div title="' . str_repeat('x', 5000) . '">Late text</div>';
$insert = $db->prepare("INSERT INTO notes (hash_id,title,content,version,updated_at)
    VALUES (?, 'Example', ?, 7, '2025-01-02 12:00:00')");
$hash = 'legacy';
$insert->bind_param('ss', $hash, $legacy);
$insert->execute();
$pending = preview_list($db)[0];
verify_preview($pending['preview'] === 'Late text' && !array_key_exists('pending_html', $pending), 'Pending preview uses full HTML without returning it');
$legacy = '<p><br></p>';
for ($i = 0; $i < 100; $i++) {
    $hash = "empty$i";
    $insert->execute();
}
$original = $db->query('SELECT content, version, updated_at FROM notes WHERE id = 1')->fetch_assoc();
verify_preview(backfill_note_previews($db, true) === ['processed' => 101, 'updated' => 0], 'Dry run');
verify_preview(backfill_note_previews($db, false) === ['processed' => 101, 'updated' => 101], 'Multiple batches');
verify_preview($original === $db->query('SELECT content, version, updated_at FROM notes WHERE id = 1')->fetch_assoc(), 'Preserves HTML, version and updated_at');
verify_preview(backfill_note_previews($db, false)['processed'] === 0, 'Rerun skips generated previews including empty strings');
$db->query("UPDATE notes SET preview = 'Stored' WHERE hash_id = 'legacy'");
verify_preview(preview_list($db, ['q' => 'Late text'])[0]['preview'] === 'Stored', 'Normal list reads cached preview');
$match = preview_list($db, ['q' => 'Late text', 'snippets' => 'match'])[0];
verify_preview($match['preview'] === 'Late text' && !array_key_exists('snippet_html', $match), 'Match snippets use live content');

$note = create_note($db, ['title' => 'New', 'content' => '<p>One</p><p>Two</p>', 'preview' => 'ignored']);
verify_preview($note['preview'] === 'One Two', 'Create generates preview');
$data = ['hash_id' => $note['hash_id'], 'expected_version' => $note['version'], 'content' => '<p>Edited</p>'];
verify_preview(save_preview_fixture($db, $data)['preview'] === 'Edited', 'Versioned save');
$data['content'] = '<p>Replacement</p>';
verify_preview(save_preview_fixture($db, $data)['error'] === 'conflict', 'Stale save rejected');
$data['force_overwrite'] = true;
verify_preview(save_preview_fixture($db, $data)['preview'] === 'Replacement', 'Forced save');
verify_preview($db->query('SELECT preview FROM notes ORDER BY id DESC LIMIT 1')->fetch_row()[0] === 'Edited', 'Conflict copy retains prior preview');
