<?php
declare(strict_types=1);

require_once __DIR__ . '/note_history.php';

function notes_group_length(string $value): int
{
    return function_exists('mb_strlen') ? mb_strlen($value, 'UTF-8') : strlen($value);
}

/** @return array{parent: string, child?: string, title: string} */
function notes_split_title(?string $raw): array
{
    $title = trim((string) $raw);
    $first = strpos($title, '.');
    if ($first === false || $first <= 0) {
        return ['parent' => 'Other', 'title' => $title];
    }

    $parent = trim(substr($title, 0, $first));
    $rest = trim(substr($title, $first + 1));
    $second = strpos($rest, '.');
    if ($second === 0) {
        return ['parent' => $parent, 'title' => trim(substr($rest, 1))];
    }

    $decimal = $second !== false
        && $second > 0
        && isset($rest[$second + 1])
        && ctype_digit($rest[$second - 1])
        && ctype_digit($rest[$second + 1]);
    if ($second === false || $decimal) {
        return ['parent' => $parent, 'title' => $rest];
    }

    return [
        'parent' => $parent,
        'child' => trim(substr($rest, 0, $second)),
        'title' => trim(substr($rest, $second + 1)),
    ];
}

function notes_group_path(?string $raw): string
{
    $split = notes_split_title($raw);
    return isset($split['child']) ? $split['parent'] . '.' . $split['child'] : $split['parent'];
}

function notes_moved_title(?string $raw, string $path): string
{
    $title = notes_split_title($raw)['title'];
    if (strcasecmp($path, 'Other') === 0 && $title !== '' && !str_contains($title, '.')) {
        return $title;
    }
    if (!str_contains($path, '.') && str_contains($title, '.')) {
        return $path . '..' . $title;
    }
    $separator = str_contains($path, '.') && preg_match('/\d$/', $path) === 1 && preg_match('/^\d/', $title) === 1
        ? '. '
        : '.';
    return $path . $separator . $title;
}

function notes_valid_group_segment(string $name): bool
{
    $length = notes_group_length($name);
    return $length >= 1
        && $length <= 40
        && strcasecmp($name, 'Other') !== 0
        && preg_match('/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u', $name) === 1;
}

function notes_valid_group_path(string $path): bool
{
    if (strcasecmp($path, 'Other') === 0) {
        return false;
    }
    $parts = explode('.', $path);
    if (count($parts) < 1 || count($parts) > 2) {
        return false;
    }
    foreach ($parts as $part) {
        if (!notes_valid_group_segment($part)) {
            return false;
        }
    }
    return true;
}

function notes_path_matches(string $title, string $path): bool
{
    $current = strtolower(notes_group_path($title));
    $target = strtolower($path);
    return $current === $target || str_starts_with($current, $target . '.');
}

function notes_renamed_path(string $fromPath, string $name, string $title): string
{
    $split = notes_split_title($title);
    if (!str_contains($fromPath, '.')) {
        return isset($split['child']) ? $name . '.' . $split['child'] : $name;
    }
    return $split['parent'] . '.' . $name;
}

function notes_destination_path(string $fromPath, string $name): string
{
    if (!str_contains($fromPath, '.')) {
        return $name;
    }
    return explode('.', $fromPath, 2)[0] . '.' . $name;
}

function rename_note_group(mysqli $conn, mixed $rename): array
{
    $path = is_array($rename) ? trim((string) ($rename['path'] ?? '')) : '';
    $name = is_array($rename) ? trim((string) ($rename['name'] ?? '')) : '';
    $confirmMerge = is_array($rename) && ($rename['confirm_merge'] ?? false) === true;

    if (!notes_valid_group_path($path) || !notes_valid_group_segment($name)) {
        return [400, ['error' => 'Enter a group name without dots.']];
    }

    return notes_write_transaction($conn, function () use ($conn, $path, $name, $confirmMerge): array {
        $result = $conn->query('SELECT id, hash_id, title, version FROM notes ORDER BY id FOR UPDATE');
        if (!$result) {
            throw new NotesNoteStorageException('select notes for group rename');
        }

        $source = [];
        $destinationCount = 0;
        $destinationLabel = notes_destination_path($path, $name);
        $destinationKey = strtolower($destinationLabel);
        $sameGroup = strcasecmp($destinationLabel, $path) === 0;

        while ($row = $result->fetch_assoc()) {
            $title = (string) $row['title'];
            if (notes_path_matches($title, $path)) {
                $source[] = $row;
                continue;
            }
            if (notes_path_matches($title, $destinationLabel)) {
                $destinationCount++;
            }
        }

        if ($source === []) {
            return [404, ['error' => 'Group not found.']];
        }

        if ($destinationCount > 0 && !$sameGroup && !$confirmMerge) {
            return [409, [
                'error' => 'merge_required',
                'destination' => $destinationLabel,
                'note_count' => count($source),
                'destination_count' => $destinationCount,
            ]];
        }

        $planned = [];
        foreach ($source as $row) {
            $nextTitle = notes_moved_title(
                (string) $row['title'],
                notes_renamed_path($path, $name, (string) $row['title'])
            );
            if (notes_group_length($nextTitle) > 120) {
                return [400, ['error' => 'A renamed title would exceed 120 characters.']];
            }
            $planned[] = [$row, $nextTitle];
        }

        $updated = [];
        $stmt = $conn->prepare('UPDATE notes SET title = ?, version = version + 1 WHERE hash_id = ? AND version = ?');
        $reload = $conn->prepare('SELECT hash_id, title, version, updated_at FROM notes WHERE hash_id = ?');
        if (!$stmt || !$reload) {
            throw new NotesNoteStorageException('prepare group rename');
        }

        foreach ($planned as [$row, $nextTitle]) {
            if ($nextTitle === $row['title']) {
                $updated[] = [
                    'hash_id' => $row['hash_id'],
                    'title' => $row['title'],
                    'version' => (int) $row['version'],
                ];
                continue;
            }

            $hashId = (string) $row['hash_id'];
            $version = (int) $row['version'];
            $before = fetch_assoc_from_stmt(notes_history_query($conn, 'SELECT * FROM notes WHERE id = ?', 'i', [(int) $row['id']]));
            notes_history_checkpoint($conn, $before);
            if (!$stmt->bind_param('ssi', $nextTitle, $hashId, $version) || !$stmt->execute()) {
                throw new NotesNoteStorageException('update renamed note');
            }
            if (!$reload->bind_param('s', $hashId) || !$reload->execute()) {
                throw new NotesNoteStorageException('reload renamed note');
            }
            $fresh = fetch_assoc_from_stmt($reload);
            if (!$fresh) {
                throw new NotesNoteStorageException('Renamed note was not found.');
            }
            $updated[] = [
                'hash_id' => $fresh['hash_id'],
                'title' => $fresh['title'],
                'version' => (int) $fresh['version'],
                'updated_at' => $fresh['updated_at'],
            ];
        }

        return [200, [
            'ok' => true,
            'path' => $destinationLabel,
            'note_count' => count($source),
            'notes' => $updated,
        ]];
    });
}
