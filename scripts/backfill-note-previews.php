<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../api/note_preview.php';
require_once __DIR__ . '/../api/database.php';

/** Process only missing previews. A concurrent save or deletion wins. */
function backfill_note_previews(mysqli $db, bool $dryRun): array {
    $lastId = 0;
    $processed = $updated = 0;
    $write = $dryRun ? null : $db->prepare(
        'UPDATE notes SET preview = ?, updated_at = updated_at
         WHERE id = ? AND version = ? AND preview IS NULL'
    );

    do {
        $rows = $db->query(
            "SELECT id, version, content FROM notes
             WHERE id > $lastId AND preview IS NULL ORDER BY id LIMIT 100"
        );
        while ($row = $rows->fetch_assoc()) {
            $lastId = (int)$row['id'];
            $version = (int)$row['version'];
            $preview = notes_list_preview((string)$row['content']);
            $processed++;
            if ($write) {
                $write->bind_param('sii', $preview, $lastId, $version);
                $write->execute();
                $updated += $write->affected_rows;
            }
        }
        $more = $rows->num_rows === 100;
        $rows->free();
    } while ($more);

    return ['processed' => $processed, 'updated' => $updated];
}

if (realpath($_SERVER['SCRIPT_FILENAME']) !== __FILE__) return;
if ($argc > 2 || ($argc === 2 && $argv[1] !== '--dry-run')) {
    fwrite(STDERR, "Usage: php scripts/backfill-note-previews.php [--dry-run]\n");
    exit(2);
}

require_once __DIR__ . '/../config.php';
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
try {
    $db = getDBConnection();
    if (!$db->query("SHOW COLUMNS FROM notes LIKE 'preview'")->num_rows) {
        fwrite(STDERR, "Apply sql/002-note-previews.sql first.\n");
        exit(1);
    }
    $dryRun = $argc === 2;
    $stats = backfill_note_previews($db, $dryRun);
    if ($dryRun) {
        printf("Dry run: %d missing previews. No changes made.\n", $stats['processed']);
    } else {
        $remaining = (int)$db->query('SELECT COUNT(*) FROM notes WHERE preview IS NULL')->fetch_row()[0];
        printf("Processed %d, updated %d, remaining %d.\n", $stats['processed'], $stats['updated'], $remaining);
        if ($remaining) {
            fwrite(STDERR, "Some notes changed during the run. Rerun to finish.\n");
            exit(1);
        }
    }
} catch (Throwable $e) {
    fwrite(STDERR, "Preview backfill failed (error " . $e->getCode() . "). Check database access and schema, then rerun.\n");
    exit(1);
}
