<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../scripts/migrate-database.php';

function verify_migration(bool $ok, string $test): void {
    if (!$ok) throw new RuntimeException($test);
    fwrite(STDOUT, "PASS: $test\n");
}

function sql_failure(callable $run, int $code): bool {
    try {
        $run();
    } catch (mysqli_sql_exception $e) {
        return $e->getCode() === $code;
    }
    return false;
}

function install_fresh_fixture(mysqli $db): void {
    $db->multi_query(file_get_contents(__DIR__ . '/../schema.sql'));
    while ($db->more_results()) {
        $db->next_result();
    }
}

function install_legacy_fixture(mysqli $db): void {
    $db->query("CREATE TABLE notes (
        id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        hash_id VARCHAR(22) NOT NULL,
        title VARCHAR(120) NOT NULL,
        content TEXT NOT NULL,
        version INT UNSIGNED NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->query("INSERT INTO notes (hash_id, title, content, version, created_at, updated_at) VALUES
        ('old-link', 'Old note', '<p>Legacy text</p>', 7, '2025-01-01 09:00:00', '2025-01-02 12:00:00')");
}

$socket = getenv('NOTES_TEST_SOCKET');
if (!$socket) {
    fwrite(STDERR, "Set NOTES_TEST_SOCKET to a disposable MariaDB instance.\n");
    exit(2);
}
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$db = mysqli_init();
$db->options(MYSQLI_OPT_INT_AND_FLOAT_NATIVE, true);
$db->real_connect('localhost', getenv('NOTES_TEST_USER') ?: 'root', getenv('NOTES_TEST_PASSWORD') ?: '', null, 0, $socket);
$db->set_charset('utf8mb4');
$databases = [];
$fixture = function (string $suffix) use ($db, &$databases): void {
    $name = 'notes_migration_test_' . bin2hex(random_bytes(5)) . '_' . $suffix;
    $db->query("CREATE DATABASE `$name`");
    $databases[] = $name;
    $db->select_db($name);
};

try {
    $fixture('fresh');
    install_fresh_fixture($db);
    install_fresh_fixture($db);
    $db->query("INSERT INTO notes (hash_id, title, content) VALUES ('first', 'First', '<p>First</p>')");
    $fresh = $db->query("SELECT version, is_pinned, preview, is_published, public_token FROM notes")->fetch_row();
    verify_migration($fresh === [1, 0, null, 0, null], 'Fresh schema supplies private and unpinned note defaults');
    verify_migration(sql_failure(fn() => $db->query(
        "INSERT INTO notes (hash_id, title, content) VALUES ('FIRST', 'Duplicate', '')"
    ), 1062), 'Fresh schema enforces unique note IDs');
    $db->query("INSERT INTO note_tags VALUES (1, 'work')");
    $db->query("INSERT INTO note_versions (note_id, title, content, tags, source_version, note_updated_at)
        VALUES (1, 'First', '<p>First</p>', '[\"work\"]', 1, CURRENT_TIMESTAMP)");
    $db->query('DELETE FROM notes WHERE id = 1');
    verify_migration($db->query('SELECT * FROM note_tags')->num_rows === 0, 'Fresh schema cascades tag deletion');
    verify_migration($db->query('SELECT * FROM note_versions')->num_rows === 0, 'Fresh schema cascades history deletion');
    verify_migration($db->query("SHOW INDEX FROM notes WHERE Key_name = 'idx_notes_list'")->num_rows === 3,
        'Fresh schema supplies the paginated list index');

    $fixture('preserve');
    install_legacy_fixture($db);
    try {
        migrate_notes_database($db);
        throw new RuntimeException('Legacy migration did not require a sharing choice');
    } catch (RuntimeException $e) {
        verify_migration(str_contains($e->getMessage(), 'Choose --legacy-sharing=')
            && $db->query("SHOW COLUMNS FROM notes LIKE 'public_token'")->num_rows === 0
            && $db->query("SHOW TABLES LIKE 'settings'")->num_rows === 0,
            'Legacy migration requires a choice before altering the schema');
    }
    $old = $db->query('SELECT * FROM notes')->fetch_assoc();
    migrate_notes_database($db, 'preserve');
    $upgraded = $db->query('SELECT * FROM notes')->fetch_assoc();
    verify_migration(array_intersect_key($upgraded, $old) === $old && $upgraded['preview'] === null
        && $upgraded['is_published'] === 1 && $upgraded['public_token'] === 'old-link',
        'Preserve mode keeps old link, content, version and timestamps');
    $db->query("UPDATE notes SET public_token = NULL, is_published = 0 WHERE hash_id = 'old-link'");
    $db->query("INSERT INTO notes (hash_id, title, content) VALUES ('new-note', 'New note', '')");
    migrate_notes_database($db, 'preserve');
    verify_migration($db->query('SELECT * FROM notes WHERE is_published != 0 OR public_token IS NOT NULL')->num_rows === 0,
        'Rerunning preserve mode leaves revoked and new notes private');

    $fixture('private');
    install_legacy_fixture($db);
    $db->query('ALTER TABLE notes ENGINE = MyISAM');
    $db->query('CREATE TABLE note_tags (note_id INT NOT NULL, tag VARCHAR(64) NOT NULL,
        PRIMARY KEY (note_id, tag)) ENGINE = MyISAM');
    $db->query("INSERT INTO note_tags VALUES (1, 'legacy')");
    migrate_notes_database($db, 'private');
    verify_migration($db->query('SELECT is_published, public_token FROM notes')->fetch_row() === [0, null]
        && $db->query('SELECT tag FROM note_tags')->fetch_row() === ['legacy'],
        'Private mode preserves old notes and tags with sharing disabled');
    $db->query('DELETE FROM notes WHERE id = 1');
    verify_migration($db->query('SELECT * FROM note_tags')->num_rows === 0,
        'Upgraded legacy tables support cascading tag deletion');

    $fixture('modern');
    install_fresh_fixture($db);
    $db->query("ALTER TABLE notes DROP KEY idx_notes_list, DROP KEY uq_notes_public_token");
    $db->query("INSERT INTO notes (hash_id, title, content, public_token, is_published, preview, is_pinned) VALUES
        ('public-note', 'Public', '<p>Original</p>', 'custom-token', 1, 'Original', 1),
        ('private-note', 'Private', '', NULL, 0, '', 0)");
    $db->query("INSERT INTO note_tags VALUES (1, 'workspace')");
    $db->query("INSERT INTO settings VALUES ('public_default_hash_id', 'public-note'), ('other', 'value')");
    $existingNotes = $db->query('SELECT * FROM notes ORDER BY id')->fetch_all(MYSQLI_ASSOC);
    migrate_notes_database($db);
    migrate_notes_database($db);
    verify_migration($existingNotes === $db->query('SELECT * FROM notes ORDER BY id')->fetch_all(MYSQLI_ASSOC)
        && $db->query('SELECT tag FROM note_tags')->fetch_row() === ['workspace']
        && get_setting($db, 'public_default_hash_id') === 'public-note' && get_setting($db, 'other') === 'value',
        'Upgrade preserves published links, private notes, settings, tags, pins and cached previews');
    verify_migration(sql_failure(fn() => $db->query("UPDATE notes SET public_token = 'custom-token' WHERE id = 2"), 1062),
        'Upgrade restores unique public tokens');

    $fixture('partial');
    install_legacy_fixture($db);
    install_fresh_fixture($db);
    $db->query('ALTER TABLE notes ADD COLUMN public_token VARCHAR(64) DEFAULT NULL');
    $db->query("UPDATE notes SET public_token = 'known-token', updated_at = updated_at");
    migrate_notes_database($db, 'preserve');
    verify_migration($db->query('SELECT is_published, public_token FROM notes')->fetch_row() === [0, 'known-token'],
        'Missing publication flag defaults to private while retaining stored tokens');

    $fixture('interrupted');
    install_legacy_fixture($db);
    install_fresh_fixture($db);
    set_setting($db, NOTES_PENDING_SHARING_MIGRATION, 'preserve');
    $db->query('ALTER TABLE notes ADD COLUMN public_token VARCHAR(64) DEFAULT NULL');
    try {
        migrate_notes_database($db, 'private');
        throw new RuntimeException('An interrupted migration changed sharing mode');
    } catch (RuntimeException $e) {
        verify_migration(str_contains($e->getMessage(), 'A sharing migration is pending'),
            'An interrupted upgrade keeps its original sharing choice');
    }
    migrate_notes_database($db);
    verify_migration($db->query('SELECT is_published, public_token FROM notes')->fetch_row() === [1, 'old-link']
        && get_setting($db, NOTES_PENDING_SHARING_MIGRATION) === null,
        'Interrupted preserve mode resumes and clears its pending marker');
    verify_migration($db->query('SELECT COUNT(*) FROM note_versions')->fetch_row() === [0],
        'Existing databases gain an empty history table without inventing older versions');
} finally {
    foreach ($databases as $name) {
        $db->query("DROP DATABASE `$name`");
    }
    $db->close();
}
