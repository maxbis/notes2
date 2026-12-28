<?php
declare(strict_types=1);

require_once __DIR__ . '/database.php';
require_once __DIR__ . '/tags_helper.php';
require_once __DIR__ . '/note_preview.php';

function notes_list_match_preview(string $html, string $query, int $maxLength = 180): string {
    $plainText = notes_list_plain_text($html);
    if ($query === '' || $plainText === '') return notes_list_preview($html, $maxLength);

    if (function_exists('mb_stripos') && function_exists('mb_substr') && function_exists('mb_strlen')) {
        $position = mb_stripos($plainText, $query, 0, 'UTF-8');
        if ($position === false) return notes_list_preview($html, $maxLength);

        $start = max(0, $position - 60);
        $snippet = trim(mb_substr($plainText, $start, $maxLength, 'UTF-8'));
        if ($start > 0) $snippet = '…' . $snippet;
        if ($start + $maxLength < mb_strlen($plainText, 'UTF-8')) $snippet .= '…';
        return $snippet;
    }

    $position = stripos($plainText, $query);
    if ($position === false) return notes_list_preview($html, $maxLength);
    $start = max(0, $position - 60);
    $snippet = trim(substr($plainText, $start, $maxLength));
    if ($start > 0) $snippet = '…' . $snippet;
    if ($start + $maxLength < strlen($plainText)) $snippet .= '…';
    return $snippet;
}

function notes_list_query_tags($rawTags): array {
    if (is_array($rawTags)) {
        return normalize_note_tags($rawTags);
    }

    if (!is_scalar($rawTags)) return [];
    return normalize_note_tags(explode(',', (string)$rawTags));
}

function notes_bind_and_execute(mysqli_stmt $stmt, string $types, array $values, string $context): void {
    if ($types !== '') {
        $bindValues = [$types];
        foreach ($values as $index => $value) {
            $values[$index] = $value;
            $bindValues[] = &$values[$index];
        }
        if (!call_user_func_array([$stmt, 'bind_param'], $bindValues)) {
            throw new RuntimeException('Note query failed.');
        }
    }

    if (!$stmt->execute()) {
        throw new RuntimeException('Note query failed.');
    }
}

function notes_fetch_all_from_stmt(mysqli_stmt $stmt): array {
    if (method_exists($stmt, 'get_result')) {
        $result = $stmt->get_result();
        if ($result === false) return [];

        $rows = [];
        while ($row = $result->fetch_assoc()) {
            $rows[] = $row;
        }
        return $rows;
    }

    $meta = $stmt->result_metadata();
    if ($meta === false) return [];

    $row = [];
    $bind = [];
    while ($field = $meta->fetch_field()) {
        $row[$field->name] = null;
        $bind[] = &$row[$field->name];
    }
    $meta->free();
    if (!$bind) return [];

    call_user_func_array([$stmt, 'bind_result'], $bind);
    $rows = [];
    while ($stmt->fetch()) {
        $rows[] = array_map(static fn($value) => $value, $row);
    }
    return $rows;
}

function notes_search_params(bool $todos, ?array $params = null): array {
    $params ??= $_GET;
    $rawLimit = $params['limit'] ?? ($todos ? 20 : 50);
    if (!is_scalar($rawLimit) || !preg_match('/^\d+$/', (string)$rawLimit)) {
        throw new InvalidArgumentException('Invalid limit');
    }
    $limit = (int)$rawLimit;
    if ($limit < 1 || $limit > 100) {
        throw new InvalidArgumentException('Limit must be between 1 and 100');
    }

    $rawQuery = $params['q'] ?? '';
    if (!is_scalar($rawQuery)) {
        throw new InvalidArgumentException($todos ? 'Invalid todo search query' : 'Invalid search query');
    }
    $query = preg_replace('/\s+/u', ' ', trim((string)$rawQuery)) ?? '';
    $queryLength = function_exists('mb_strlen') ? mb_strlen($query, 'UTF-8') : strlen($query);
    if ($queryLength > 200) {
        throw new InvalidArgumentException($todos
            ? 'Todo search query must be 200 characters or fewer'
            : 'Search query must be 200 characters or fewer');
    }
    return [$limit, $query];
}

function notes_list_cursor($raw): array {
    $decoded = is_string($raw) && strlen($raw) <= 128 ? base64_decode($raw, true) : false;
    $key = $decoded === false ? null : json_decode($decoded, true);
    if (!is_array($key) || array_keys($key) !== [0, 1, 2]
        || !in_array($key[0], [0, 1], true)
        || !is_string($key[1])
        || !preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/D', $key[1])
        || !is_int($key[2]) || $key[2] < 1) {
        throw new InvalidArgumentException('Invalid notes cursor');
    }
    return $key;
}

function notes_read_list(mysqli $conn, array $params): array {
    [$limit, $query] = notes_search_params(false, $params);

    $rawSnippetMode = $params['snippets'] ?? '';
    if (!is_scalar($rawSnippetMode)) {
        throw new InvalidArgumentException('Invalid snippet mode');
    }
    $snippetMode = (string)$rawSnippetMode;
    if (!in_array($snippetMode, ['', 'match'], true)) {
        throw new InvalidArgumentException('Invalid snippet mode');
    }
    $includeMatchSnippets = $snippetMode === 'match' && $query !== '';

    $tags = notes_list_query_tags($params['tags'] ?? []);
    $where = [];
    $types = '';
    $values = [];

    if ($query !== '') {
        $where[] = '(
            LOCATE(?, n.title) > 0
            OR LOCATE(?, n.content) > 0
            OR EXISTS (
                SELECT 1
                FROM note_tags search_tag
                WHERE search_tag.note_id = n.id
                  AND LOCATE(?, search_tag.tag) > 0
            )
        )';
        $types .= 'sss';
        array_push($values, $query, $query, $query);
    }

    if ($tags) {
        $tagPlaceholders = implode(',', array_fill(0, count($tags), '?'));
        $where[] = "(
            SELECT COUNT(DISTINCT filter_tag.tag)
            FROM note_tags filter_tag
            WHERE filter_tag.note_id = n.id
              AND filter_tag.tag IN ($tagPlaceholders)
        ) = ?";
        $types .= str_repeat('s', count($tags)) . 'i';
        foreach ($tags as $tag) {
            $values[] = $tag;
        }
        $values[] = count($tags);
    }

    if (isset($params['cursor'])) {
        [$pin, $updated, $id] = notes_list_cursor($params['cursor']);
        // Strictly after the last returned row in the descending list order.
        $where[] = '(n.is_pinned < ?
            OR (n.is_pinned = ? AND n.updated_at < ?)
            OR (n.is_pinned = ? AND n.updated_at = ? AND n.id < ?))';
        $types .= 'iisisi';
        array_push($values, $pin, $pin, $updated, $pin, $updated, $id);
    }

    $whereSql = $where ? 'WHERE ' . implode(' AND ', $where) : '';
    $fetchLimit = $limit + 1;
    $types .= 'i';
    $values[] = $fetchLimit;

    $contentSelection = $includeMatchSnippets
        ? 'n.content AS snippet_html'
        : 'n.preview, CASE WHEN n.preview IS NULL THEN n.content END AS pending_html';
    $sql = "
        SELECT
            n.id,
            n.hash_id,
            n.title,
            n.public_token,
            n.is_published,
            $contentSelection,
            n.is_pinned,
            n.created_at,
            n.updated_at,
            n.version
        FROM notes n
        $whereSql
        ORDER BY n.is_pinned DESC, n.updated_at DESC, n.id DESC
        LIMIT ?
    ";
    $stmt = $conn->prepare($sql);
    if (!$stmt) throw new RuntimeException('Note query failed.');
    notes_bind_and_execute($stmt, $types, $values, 'metadata notes list');

    $notes = notes_fetch_all_from_stmt($stmt);
    $stmt->close();
    $hasMore = count($notes) > $limit;
    $nextCursor = null;
    if ($hasMore) {
        $notes = array_slice($notes, 0, $limit);
        $last = $notes[$limit - 1];
        $nextCursor = base64_encode(json_encode([
            (int)$last['is_pinned'], $last['updated_at'], (int)$last['id']
        ]));
    }
    $notes = attach_tags_to_notes($conn, $notes);
    foreach ($notes as &$note) {
        if ($includeMatchSnippets) {
            $note['preview'] = notes_list_match_preview((string)$note['snippet_html'], $query);
        } elseif ($note['preview'] === null) {
            // Keep existing notes readable while the CLI backfill is running.
            $note['preview'] = notes_list_preview((string)$note['pending_html']);
        }
        unset($note['snippet_html'], $note['pending_html'], $note['id']);
    }
    unset($note);

    return [
        'notes' => $notes,
        'next_cursor' => $nextCursor,
        'has_more' => $hasMore,
        'query' => [
            'q' => $query,
            'tags' => $tags,
            'limit' => $limit,
        ],
    ];
}

function notes_read_one(mysqli $conn, string $hashId, bool $freshnessOnly = false): ?array {
    $columns = $freshnessOnly ? 'version, updated_at' : '*';
    $stmt = $conn->prepare("SELECT $columns FROM notes WHERE hash_id = ?");
    if (!$stmt) throw new RuntimeException('Note query failed.');
    notes_bind_and_execute($stmt, 's', [$hashId], 'single note');
    $note = fetch_assoc_from_stmt($stmt);
    $stmt->close();
    return attach_tags_to_note($conn, $note);
}
