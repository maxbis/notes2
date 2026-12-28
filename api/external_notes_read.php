<?php
declare(strict_types=1);

require_once __DIR__ . '/note_read.php';

// Authenticated encryption keeps database sort IDs private and rejects tampering.
// This also binds a cursor to its search filters and the current read token.
function notes_external_cursor(string $value, string $token, array $filters, bool $encode): string
{
    $key = hash('sha256', $token, true);
    $aad = json_encode($filters, JSON_THROW_ON_ERROR);
    if ($encode) {
        $iv = random_bytes(12);
        $ciphertext = openssl_encrypt($value, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag, $aad);
        if ($ciphertext === false) throw new RuntimeException('Cursor encoding failed.');
        return rtrim(strtr(base64_encode($iv . $tag . $ciphertext), '+/', '-_'), '=');
    }
    if (strlen($value) > 512 || preg_match('/^[A-Za-z0-9_-]+$/D', $value) !== 1) {
        throw new InvalidArgumentException('Invalid notes cursor.');
    }
    $raw = base64_decode(strtr($value, '-_', '+/'), true);
    $plain = $raw !== false && strlen($raw) > 28
        ? openssl_decrypt(substr($raw, 28), 'aes-256-gcm', $key, OPENSSL_RAW_DATA,
            substr($raw, 0, 12), substr($raw, 12, 16), $aad)
        : false;
    if ($plain === false) throw new InvalidArgumentException('Invalid notes cursor.');
    return $plain;
}

function notes_external_read_params(array $params, string $token): array
{
    $allowed = array_key_exists('id', $params) ? ['id'] : ['q', 'tags', 'cursor', 'limit'];
    if (array_diff(array_keys($params), $allowed)) {
        throw new InvalidArgumentException('Unknown or incompatible query parameters.');
    }
    foreach ($params as $value) {
        if (!is_string($value) || preg_match('//u', $value) !== 1 || preg_match('/[\x00-\x1f\x7f]/', $value)) {
            throw new InvalidArgumentException('Query parameters must be valid text strings.');
        }
    }
    if (isset($params['id'])) {
        if (preg_match('/^[A-Za-z0-9]{22}$/D', $params['id']) !== 1) {
            throw new InvalidArgumentException('Invalid note ID.');
        }
        return $params;
    }
    if (strlen($params['q'] ?? '') > 800 || strlen($params['limit'] ?? '') > 3) {
        throw new InvalidArgumentException('Query parameter is too long.');
    }
    [$limit, $query] = notes_search_params(false, $params);
    $rawTags = $params['tags'] ?? '';
    if (strlen($rawTags) > 2600) throw new InvalidArgumentException('Too many or oversized tags.');
    $tagParts = $rawTags === '' ? [] : explode(',', $rawTags);
    if (count($tagParts) > 10) throw new InvalidArgumentException('At most 10 tags are allowed.');
    foreach ($tagParts as $tag) {
        if (trim($tag) === '' || notes_external_string_length(trim($tag)) > 64) {
            throw new InvalidArgumentException('Tags must contain 1 through 64 characters.');
        }
    }
    $tags = notes_list_query_tags($tagParts);
    $filters = [$query, $tags];
    $result = ['q' => $query, 'tags' => $tags, 'limit' => $limit, 'snippets' => 'match'];
    if (isset($params['cursor'])) {
        $result['cursor'] = notes_external_cursor($params['cursor'], $token, $filters, false);
        notes_list_cursor($result['cursor']);
    }
    return $result;
}

function notes_external_read(string $token): void
{
    try {
        $params = notes_external_read_params($_GET, $token);
    } catch (InvalidArgumentException $e) {
        notes_external_error(400, 'invalid_parameters', $e->getMessage());
    }

    require_once dirname(__DIR__) . '/config.php';
    require dirname(__DIR__) . '/app_config.php';
    try {
        mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
        $conn = getDBConnection();
        if (isset($params['id'])) {
            $row = notes_read_one($conn, $params['id']);
            $conn->close();
            if ($row === null) notes_external_error(404, 'not_found', 'Note not found.');
            $response = ['ok' => true, 'note' => [
                'id' => (string)$row['hash_id'],
                'title' => (string)$row['title'],
                'content_html' => (string)$row['content'],
                'content_text' => notes_list_plain_text((string)$row['content']),
                'tags' => $row['tags'],
                'updated_at' => $row['updated_at'],
                'url' => notes_external_note_url($baseUrl, (string)$row['hash_id']),
            ]];
        } else {
            $page = notes_read_list($conn, $params);
            $conn->close();
            $notes = array_map(static fn(array $row): array => [
                'id' => (string)$row['hash_id'],
                'title' => (string)$row['title'],
                'excerpt' => (string)$row['preview'],
                'tags' => $row['tags'],
                'updated_at' => $row['updated_at'],
                'url' => notes_external_note_url($baseUrl, (string)$row['hash_id']),
            ], $page['notes']);
            $cursor = $page['next_cursor'];
            $response = ['ok' => true, 'notes' => $notes,
                'has_more' => $page['has_more'],
                'next_cursor' => $cursor === null ? null : notes_external_cursor(
                    $cursor, $token, [$params['q'], $params['tags']], true),
                'query' => $page['query'],
            ];
        }
    } catch (Throwable $e) {
        notes_external_error(500, 'internal_error', 'Internal Server Error.');
    }
    header('Content-Type: application/json; charset=UTF-8');
    echo json_encode($response, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
}
