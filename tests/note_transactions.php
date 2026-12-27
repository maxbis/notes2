<?php
declare(strict_types=1);

// Set NOTES_TEST_SOCKET to a disposable local MariaDB socket. The test creates a
// temporary database and needs CREATE DATABASE, TRIGGER, DROP, and PROCESS privileges.
if (PHP_SAPI !== 'cli') exit;

require_once __DIR__ . '/../api/config.php';
require_once __DIR__ . '/../api/note_create.php';
require_once __DIR__ . '/../api/handlers/put.php';

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);

function transaction_test_connection(?string $database): mysqli
{
    $socket = getenv('NOTES_TEST_SOCKET');
    if (!$socket || !str_starts_with($socket, '/')) {
        throw new RuntimeException('Set NOTES_TEST_SOCKET to an absolute disposable MariaDB socket path.');
    }
    $db = mysqli_init();
    $db->real_connect('localhost', 'root', '', $database, 0, $socket, MYSQLI_CLIENT_FOUND_ROWS);
    $db->set_charset('utf8mb4');
    $db->query('SET SESSION innodb_lock_wait_timeout = 10');
    return $db;
}

function verify_transaction(bool $ok, string $test): void
{
    if (!$ok) throw new RuntimeException($test);
    fwrite(STDOUT, "PASS: $test\n");
}

function transaction_test_put(mysqli $db, array $data): array
{
    ob_start();
    try {
        update_note_content($db, $data);
        return [http_response_code(), json_decode(ob_get_contents(), true, 512, JSON_THROW_ON_ERROR)];
    } finally {
        ob_end_clean();
    }
}

function transaction_test_rejected_tag(callable $write): void
{
    try {
        $write();
    } catch (mysqli_sql_exception $e) {
        if ($e->getCode() === 1644) return;
        throw $e;
    } catch (NotesNoteStorageException $e) {
        if ($e->getMessage() === 'execute: insert note tag') return;
        throw $e;
    }
    throw new RuntimeException('Expected an injected tag insert failure.');
}

function transaction_test_state(mysqli $db): array
{
    return [
        $db->query('SELECT * FROM notes ORDER BY id')->fetch_all(MYSQLI_ASSOC),
        $db->query('SELECT * FROM note_tags ORDER BY note_id, tag')->fetch_all(MYSQLI_ASSOC),
        $db->query('SELECT * FROM note_versions ORDER BY id')->fetch_all(MYSQLI_ASSOC),
    ];
}

function transaction_test_overlap(mysqli $db, string $database, string $operation, array $data): array|bool
{
    $command = [PHP_BINARY, __FILE__, 'worker', $database, $operation, json_encode($data, JSON_THROW_ON_ERROR)];
    $worker = proc_open($command, [1 => ['pipe', 'w'], 2 => STDERR], $pipes);
    if (!is_resource($worker)) throw new RuntimeException('Could not start concurrent test worker.');

    try {
        stream_set_timeout($pipes[1], 12);
        $threadId = (int) fgets($pipes[1]);
        if ($threadId === 0) throw new RuntimeException('Concurrent test worker did not connect.');

        $deadline = microtime(true) + 5;
        do {
            $wait = $db->query(
                'SELECT 1 FROM information_schema.INNODB_LOCK_WAITS AS waits'
                . ' JOIN information_schema.INNODB_TRX AS trx ON trx.trx_id = waits.requesting_trx_id'
                . " WHERE trx.trx_mysql_thread_id = $threadId"
            )->fetch_row();
            if ($wait) break;
            // InnoDB refreshes lock metadata at most once per 100 ms.
            usleep(150000);
        } while (microtime(true) < $deadline);

        if (!$wait) throw new RuntimeException('Concurrent write did not wait for the in-flight note.');
        $db->commit();
        return json_decode(stream_get_contents($pipes[1]), true, 512, JSON_THROW_ON_ERROR);
    } finally {
        $db->rollback();
        fclose($pipes[1]);
        proc_close($worker);
    }
}

if (($argv[1] ?? '') === 'worker') {
    [, , $database, $operation, $payload] = $argv;
    if (!preg_match('/^notes_tx_test_[a-f0-9]{12}$/', $database)) {
        throw new RuntimeException('Invalid fixture database name.');
    }
    $worker = transaction_test_connection($database);
    $data = json_decode($payload, true, 512, JSON_THROW_ON_ERROR);
    fwrite(STDOUT, "$worker->thread_id\n");
    $result = match ($operation) {
        'create' => create_note($worker, $data),
        'default' => save_public_default($worker, $data['hash_id']),
        'disable' => change_note_sharing($worker, $data['hash_id'], 'disable'),
        'put' => transaction_test_put($worker, $data),
        'restore' => notes_history_restore($worker, $data),
    };
    fwrite(STDOUT, json_encode($result, JSON_THROW_ON_ERROR));
    exit;
}

$database = 'notes_tx_test_' . bin2hex(random_bytes(6));
$db = transaction_test_connection(null);
$db->query("CREATE DATABASE `$database`");

try {
    $db->select_db($database);
    $db->multi_query(file_get_contents(__DIR__ . '/../schema.sql'));
    while ($db->more_results()) $db->next_result();
    $db->query("CREATE TRIGGER reject_test_tag BEFORE INSERT ON note_tags FOR EACH ROW
        BEGIN
            IF NEW.tag = 'reject-me' THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Injected tag insert failure';
            END IF;
        END");
    $observer = transaction_test_connection($database);

    $hashId = str_repeat('a', 22);
    $draft = ['hash_id' => $hashId, 'title' => 'Draft', 'content' => '<p>Draft</p>', 'tags' => ['a-tag', 'reject-me']];
    transaction_test_rejected_tag(fn() => create_note($db, $draft));
    verify_transaction(transaction_test_state($observer) === [[], [], []], 'failed creation rolls back the note and earlier tags');

    // Both notes occupy the same empty index gap. An open write on one must
    // not block the other from inserting its first tag.
    $left = create_note($db, ['title' => 'Left']);
    $right = create_note($db, ['title' => 'Right']);
    $observer->query('SET SESSION innodb_lock_wait_timeout = 2');
    $db->begin_transaction();
    $db->query('SELECT id FROM notes WHERE id = ' . (int) $left['id'] . ' FOR UPDATE');
    replace_note_tags($db, (int) $left['id'], ['left']);
    [$status, $other] = transaction_test_put($observer, [
        'hash_id' => $right['hash_id'], 'expected_version' => 1,
        'title' => 'Right', 'tags' => ['right'],
    ]);
    $db->rollback();
    verify_transaction($status === 200 && $other['tags'] === ['right'], 'unrelated notes can acquire first tags concurrently');

    change_note_sharing($db, $left['hash_id'], 'publish');
    change_note_sharing($db, $right['hash_id'], 'publish');
    save_public_default($db, $left['hash_id']);
    $db->begin_transaction();
    set_setting($db, 'public_default_hash_id', $right['hash_id']);
    transaction_test_overlap($db, $database, 'disable', $left);
    verify_transaction(get_setting($observer, 'public_default_hash_id') === $right['hash_id'],
        'disabling a note preserves a concurrently chosen default');
    $db->begin_transaction();
    $db->query('UPDATE notes SET is_published = 0, public_token = NULL WHERE id = ' . (int) $right['id']);
    set_setting($db, 'public_default_hash_id', '');
    $accepted = transaction_test_overlap($db, $database, 'default', $right);
    verify_transaction(!$accepted && get_setting($observer, 'public_default_hash_id') === '',
        'default selection waits for an in-flight revocation and rejects the private note');

    $draft['tags'] = ['draft-tag'];
    $created = create_note($db, $draft);
    $duplicate = create_note($db, array_replace($draft, ['title' => 'Duplicate', 'tags' => ['reject-me']]));
    verify_transaction(!isset($created['draft_replayed']) && ($duplicate['draft_replayed'] ?? false) === true && array_diff_key($duplicate, ['draft_replayed' => true]) === $created
        && $created['tags'] === ['draft-tag'], 'draft retry identifies the saved note and tags with found rows enabled');

    $save = [
        'hash_id' => $hashId,
        'expected_version' => 1,
        'title' => 'Edited',
        'content' => '<p>Edited</p>',
        'is_pinned' => 1,
        'tags' => ['a-tag', 'reject-me'],
    ];
    $original = transaction_test_state($observer);
    // Older PHP and custom installations can use mysqli's false return instead of exceptions.
    mysqli_report(MYSQLI_REPORT_OFF);
    try {
        transaction_test_rejected_tag(fn() => transaction_test_put($db, $save));
    } finally {
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
    }
    verify_transaction(transaction_test_state($observer) === $original, 'failed versioned save rolls back content, preview, pin, version, and tags');

    $longTitle = str_repeat('🌿', 120);
    $successfulSave = array_replace($save, ['title' => $longTitle, 'tags' => ['edited-tag']]);
    [$status, $updated] = transaction_test_put($db, $successfulSave);
    verify_transaction($status === 200 && $updated['version'] === 2 && $updated['tags'] === ['edited-tag'], 'the same version can be retried after rollback');

    $overwrite = array_replace($save, ['force_overwrite' => true, 'title' => 'Overwrite', 'content' => '<p>Overwrite</p>']);
    $beforeOverwrite = transaction_test_state($observer);
    transaction_test_rejected_tag(fn() => transaction_test_put($db, $overwrite));
    verify_transaction(transaction_test_state($observer) === $beforeOverwrite, 'failed forced save rolls back its backup, original note, and all tags');

    $concurrentDraftId = str_repeat('b', 22);
    $db->begin_transaction();
    $db->query("INSERT INTO notes (hash_id, title, content) VALUES ('$concurrentDraftId', 'First draft', '<p>First</p>')");
    replace_note_tags($db, (int) $db->insert_id, ['first-draft-tag']);
    $duplicate = transaction_test_overlap($db, $database, 'create', [
        'hash_id' => $concurrentDraftId, 'title' => 'Second draft', 'tags' => ['reject-me'],
    ]);
    verify_transaction($duplicate['title'] === 'First draft' && $duplicate['tags'] === ['first-draft-tag'], 'concurrent draft retry waits for the committed note and tags');

    $db->begin_transaction();
    $db->query("UPDATE notes SET title = 'Concurrent update', content = '<p>Concurrent update</p>',
        preview = 'Concurrent update', version = 3 WHERE hash_id = '$hashId'");
    replace_note_tags($db, (int) $created['id'], ['concurrent-tag']);
    [$status, $conflict] = transaction_test_overlap($db, $database, 'put', array_replace($save, [
        'expected_version' => 2,
    ]));
    verify_transaction(
        $status === 409 && $conflict['server_version'] === 3 && $conflict['expected_version'] === 2
            && $conflict['behind_by'] === 1 && $conflict['content'] === '<p>Concurrent update</p>',
        'a concurrent stale save reports the committed winner and version'
    );

    $db->begin_transaction();
    $stmt = $db->prepare("UPDATE notes SET title = ?, content = '<p>Intervening edit</p>',
        preview = 'Intervening edit', version = 4 WHERE hash_id = ?");
    $stmt->bind_param('ss', $longTitle, $hashId);
    $stmt->execute();
    replace_note_tags($db, (int) $created['id'], ['intervening-tag']);
    [$status, $updated] = transaction_test_overlap($db, $database, 'put', array_replace($overwrite, [
        'expected_version' => 3, 'tags' => ['overwrite-tag'],
    ]));
    $backup = $observer->query("SELECT * FROM notes WHERE title LIKE '% (version overwritten)'")->fetch_assoc();
    verify_transaction($status === 200 && $updated['version'] === 5 && $updated['tags'] === ['overwrite-tag'], 'concurrent forced save updates the latest version');
    verify_transaction(
        $backup !== null && $backup['title'] === str_repeat('🌿', 98) . ' (version overwritten)'
            && $backup['preview'] === 'Intervening edit' && $backup['content'] === '<p>Intervening edit</p>'
            && load_note_tags_for_note_id($observer, (int) $backup['id']) === ['intervening-tag'],
        'concurrent forced save backs up the overwritten content and tags, with room for the title suffix'
    );

    $history = $observer->query('SELECT id FROM note_versions WHERE note_id = ' . (int) $created['id'])->fetch_all(MYSQLI_ASSOC);
    verify_transaction(count($history) === 1, 'serialized concurrent saves keep only one checkpoint within the hour');
    $db->begin_transaction();
    $db->query("UPDATE notes SET version = 6, content = '<p>Newer than restore</p>' WHERE hash_id = '$hashId'");
    [$status] = transaction_test_overlap($db, $database, 'restore', [
        'hash_id' => $hashId, 'version_id' => (int) $history[0]['id'], 'expected_version' => 5,
    ]);
    verify_transaction($status === 409
        && (int) $observer->query('SELECT COUNT(*) FROM note_versions WHERE note_id = ' . (int) $created['id'])->fetch_row()[0] === 1,
        'restore waits for an in-flight edit and rejects its stale version without creating a checkpoint');
} finally {
    $db->rollback();
    $db->query("DROP DATABASE `$database`");
}
