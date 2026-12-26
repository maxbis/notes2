<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../api/database.php';
require_once __DIR__ . '/../api/settings_helper.php';

const NOTES_PENDING_SHARING_MIGRATION = 'notes_migration_pending_legacy_sharing';

function notes_migration_has_unique_index(mysqli $db, string $column): bool {
    $stmt = $db->prepare(
        "SELECT 1 FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notes' AND NON_UNIQUE = 0
         GROUP BY INDEX_NAME
         HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME = ? AND SUB_PART IS NULL) = 1
         LIMIT 1"
    );
    $stmt->bind_param('s', $column);
    $stmt->execute();
    $found = $stmt->get_result()->num_rows === 1;
    $stmt->close();
    return $found;
}

function notes_migration_upgrade(mysqli $db, ?string $legacySharing): void {
    $tables = $db->query(
        "SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('notes', 'settings', 'note_tags')"
    )->fetch_all(MYSQLI_ASSOC);
    $engines = array_column($tables, 'ENGINE', 'TABLE_NAME');
    if (!isset($engines['notes'])) {
        throw new RuntimeException('No notes table found. Use schema.sql for a fresh database.');
    }

    $columns = array_column($db->query('SHOW COLUMNS FROM notes')->fetch_all(MYSQLI_ASSOC), 'Field');
    $legacy = !in_array('public_token', $columns, true) && !in_array('is_published', $columns, true);
    $pending = isset($engines['settings']) ? get_setting($db, NOTES_PENDING_SHARING_MIGRATION) : null;
    if ($pending !== null && !in_array($pending, ['preserve', 'private'], true)) {
        throw new RuntimeException('Invalid pending sharing migration value. Check the migration settings against the backup.');
    }
    if ($pending !== null && $legacySharing !== null && $legacySharing !== $pending) {
        throw new RuntimeException('A sharing migration is pending. Rerun without a sharing option to resume it.');
    }
    if ($legacy && $pending === null && $legacySharing === null) {
        throw new RuntimeException('This database predates sharing controls. Choose --legacy-sharing=preserve or --legacy-sharing=private.');
    }

    if ($engines['notes'] !== 'InnoDB') {
        $db->query('ALTER TABLE notes ENGINE = InnoDB');
    }
    if (!notes_migration_has_unique_index($db, 'hash_id')) {
        $db->query('ALTER TABLE notes ADD UNIQUE KEY uq_notes_hash_id (hash_id)');
    }

    // The bootstrap schema also creates settings and tags if an older database lacks them.
    $db->multi_query(file_get_contents(__DIR__ . '/../schema.sql'));
    while ($db->more_results()) {
        $db->next_result();
    }
    foreach (['settings', 'note_tags'] as $table) {
        if (isset($engines[$table]) && $engines[$table] !== 'InnoDB') {
            $db->query("ALTER TABLE $table ENGINE = InnoDB");
        }
    }

    $tagRules = $db->query(
        "SELECT rc.DELETE_RULE, COUNT(*) AS COLUMN_COUNT
         FROM information_schema.REFERENTIAL_CONSTRAINTS rc
         JOIN information_schema.KEY_COLUMN_USAGE k
           ON k.CONSTRAINT_SCHEMA = rc.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
           AND k.TABLE_NAME = rc.TABLE_NAME
         WHERE rc.CONSTRAINT_SCHEMA = DATABASE() AND rc.TABLE_NAME = 'note_tags'
         GROUP BY rc.CONSTRAINT_NAME, rc.DELETE_RULE
         HAVING MAX(k.COLUMN_NAME = 'note_id' AND k.REFERENCED_TABLE_SCHEMA = DATABASE()
           AND k.REFERENCED_TABLE_NAME = 'notes' AND k.REFERENCED_COLUMN_NAME = 'id') = 1"
    )->fetch_all(MYSQLI_NUM);
    if (!$tagRules) {
        $db->query('ALTER TABLE note_tags ADD CONSTRAINT fk_note_tags_note_id
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE');
    } elseif (count($tagRules) !== 1 || $tagRules[0][0] !== 'CASCADE' || (int) $tagRules[0][1] !== 1) {
        throw new RuntimeException('The existing note_tags foreign key must cascade note deletions.');
    }
    $db->query('ALTER TABLE note_tags ADD INDEX IF NOT EXISTS idx_note_tags_tag (tag)');

    if ($legacy && $pending === null) {
        // Keep the choice across DDL's implicit commits so an interrupted upgrade can resume.
        $pending = $legacySharing;
        set_setting($db, NOTES_PENDING_SHARING_MIGRATION, $pending);
    }
    $db->query('ALTER TABLE notes
        ADD COLUMN IF NOT EXISTS public_token VARCHAR(64) DEFAULT NULL AFTER hash_id,
        ADD COLUMN IF NOT EXISTS is_published TINYINT(1) NOT NULL DEFAULT 0 AFTER public_token,
        ADD COLUMN IF NOT EXISTS is_pinned TINYINT(1) NOT NULL DEFAULT 0');
    if (!notes_migration_has_unique_index($db, 'public_token')) {
        $db->query('ALTER TABLE notes ADD UNIQUE KEY uq_notes_public_token (public_token)');
    }
    $db->query(file_get_contents(__DIR__ . '/../sql/001-notes-pagination-index.sql'));
    $db->query(file_get_contents(__DIR__ . '/../sql/002-note-previews.sql'));

    if ($pending !== null) {
        $db->begin_transaction();
        try {
            if ($pending === 'preserve') {
                $db->query('UPDATE notes SET public_token = hash_id, is_published = 1, updated_at = updated_at
                    WHERE public_token IS NULL AND is_published = 0');
            }
            $stmt = $db->prepare('DELETE FROM settings WHERE name = ?');
            $settingName = NOTES_PENDING_SHARING_MIGRATION;
            $stmt->bind_param('s', $settingName);
            $stmt->execute();
            $stmt->close();
            $db->commit();
        } catch (Throwable $e) {
            $db->rollback();
            throw $e;
        }
    }
}

function migrate_notes_database(mysqli $db, ?string $legacySharing = null): void {
    if ($legacySharing !== null && !in_array($legacySharing, ['preserve', 'private'], true)) {
        throw new InvalidArgumentException('Invalid legacy sharing mode.');
    }
    $dbName = $db->query('SELECT DATABASE()')->fetch_row()[0];
    if ($dbName === null) {
        throw new RuntimeException('Select the Notes database before migrating.');
    }
    $lockName = 'notes-schema-' . substr(hash('sha256', $dbName), 0, 40);
    if ((int) $db->query("SELECT GET_LOCK('$lockName', 0)")->fetch_row()[0] !== 1) {
        throw new RuntimeException('A Notes migration is already running for this database.');
    }
    try {
        notes_migration_upgrade($db, $legacySharing);
    } finally {
        $db->query("DO RELEASE_LOCK('$lockName')");
    }
}

if (realpath($_SERVER['SCRIPT_FILENAME']) !== __FILE__) return;
$legacySharing = match ($argv[1] ?? null) {
    null => null,
    '--legacy-sharing=preserve' => 'preserve',
    '--legacy-sharing=private' => 'private',
    default => false,
};
if ($argc > 2 || $legacySharing === false) {
    fwrite(STDERR, "Usage: php scripts/migrate-database.php [--legacy-sharing=preserve|private]\n");
    exit(2);
}

require_once __DIR__ . '/../config.php';
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
try {
    migrate_notes_database(getDBConnection(), $legacySharing);
    fwrite(STDOUT, "Notes schema is up to date.\n");
} catch (Throwable $e) {
    fwrite(STDERR, 'Notes migration failed. ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
