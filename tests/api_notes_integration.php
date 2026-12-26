<?php
declare(strict_types=1);

/**
 * Integration tests for POST /api/notes.
 *
 * Required environment variables:
 * - NOTES_TEST_BASE_URL (for example http://127.0.0.1:8765)
 * - NOTES_API_TOKEN (must match the server process)
 *
 * Optional:
 * - NOTES_TEST_VALIDATION_COOKIE (falls back to the first local validkeys.txt entry)
 * - NOTES_TEST_LOG_FILE (checked to ensure the token was not logged)
 */

$testBaseUrl = rtrim((string) getenv('NOTES_TEST_BASE_URL'), '/');
$token = (string) getenv('NOTES_API_TOKEN');
if ($testBaseUrl === '' || $token === '') {
    fwrite(STDERR, "Set NOTES_TEST_BASE_URL and NOTES_API_TOKEN before running this test.\n");
    exit(2);
}

require_once dirname(__DIR__) . '/config.php';
// Mirror the HTTPS request seen by the API, including the test router's simulated TLS.
$_SERVER['SERVER_NAME'] = parse_url($testBaseUrl, PHP_URL_HOST);
$_SERVER['SERVER_PORT'] = (string) (parse_url($testBaseUrl, PHP_URL_PORT) ?? 443);
$_SERVER['HTTPS'] = 'on';
require dirname(__DIR__) . '/app_config.php';
require_once dirname(__DIR__) . '/api/database.php';

/** @return array{status: int, body: string, json: mixed} */
function request(string $url, string $method, ?string $body = null, array $headers = []): array
{
    $options = [
        'method' => $method,
        'ignore_errors' => true,
        'timeout' => 10,
        'header' => implode("\r\n", $headers),
    ];
    if ($body !== null) {
        $options['content'] = $body;
    }
    $context = stream_context_create(['http' => $options]);
    $responseBody = file_get_contents($url, false, $context);
    $responseHeaders = $http_response_header ?? [];
    preg_match('/\s(\d{3})\s/', $responseHeaders[0] ?? '', $matches);
    $status = isset($matches[1]) ? (int) $matches[1] : 0;
    $bodyText = $responseBody === false ? '' : $responseBody;

    return [
        'status' => $status,
        'body' => $bodyText,
        'json' => json_decode($bodyText, true),
    ];
}

function assert_true(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
    echo "PASS: {$message}\n";
}

function api_request(string $testBaseUrl, string $token, string $body, ?string $authorization = null): array
{
    $headers = ['Content-Type: application/json', 'Accept: application/json'];
    if ($authorization !== '') {
        $headers[] = 'Authorization: ' . ($authorization ?? 'Bearer ' . $token);
    }
    return request($testBaseUrl . '/api/notes', 'POST', $body, $headers);
}

$createdHashIds = [];
$conn = getDBConnection();

try {
    $unique = bin2hex(random_bytes(6));
    $title = 'API integration ' . $unique;
    $content = '<h2>Studievoortgang</h2><p>Alles op schema.</p>';
    $valid = api_request($testBaseUrl, $token, json_encode([
        'title' => $title,
        'content_html' => $content,
        'group' => 'ROC',
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

    assert_true($valid['status'] === 201, 'a valid request returns 201');
    assert_true(($valid['json']['ok'] ?? false) === true, 'a valid response has ok=true');
    $hashId = (string) ($valid['json']['note']['id'] ?? '');
    assert_true((bool) preg_match('/^[A-Za-z0-9]{22}$/', $hashId), 'the response contains a note ID');
    $createdHashIds[] = $hashId;
    assert_true(
        ($valid['json']['note']['url'] ?? null) === rtrim($baseUrl, '/') . '/app.php?note=' . $hashId,
        'the editor URL uses the configured application base URL'
    );

    $stmt = $conn->prepare('SELECT title, content FROM notes WHERE hash_id = ?');
    $stmt->bind_param('s', $hashId);
    $stmt->execute();
    $stored = fetch_assoc_from_stmt($stmt);
    assert_true($stored !== null, 'a valid request creates exactly one retrievable note');
    assert_true($stored['title'] === 'ROC. ' . $title, 'title and group are stored in the existing title-prefix format');
    assert_true($stored['content'] === $content, 'safe HTML content is stored unchanged');

    $missingAuth = api_request($testBaseUrl, $token, '{}', '');
    assert_true($missingAuth['status'] === 401, 'a missing Authorization header returns 401');

    $wrongAuth = api_request($testBaseUrl, $token, '{}', 'Bearer wrong-token');
    assert_true($wrongAuth['status'] === 401, 'a wrong token returns 401');

    $wrongScheme = api_request($testBaseUrl, $token, '{}', 'Basic ' . base64_encode('user:pass'));
    assert_true($wrongScheme['status'] === 401, 'a different authentication scheme returns 401');

    $invalidJson = api_request($testBaseUrl, $token, '{not-json');
    assert_true($invalidJson['status'] === 400, 'invalid JSON returns 400');

    foreach ([
        ['content_html' => '<p>Body</p>'],
        ['title' => '', 'content_html' => '<p>Body</p>'],
        ['title' => 'Title'],
        ['title' => 'Title', 'content_html' => ''],
    ] as $invalidPayload) {
        $invalid = api_request($testBaseUrl, $token, json_encode($invalidPayload));
        assert_true($invalid['status'] === 400, 'missing or empty required fields return 400');
    }

    $unsafe = api_request($testBaseUrl, $token, json_encode([
        'title' => 'Sanitize ' . $unique,
        'content_html' => '<script>alert(1)</script><p onclick="alert(2)">Safe</p><a href="javascript:alert(3)">link</a>',
    ]));
    assert_true($unsafe['status'] === 201, 'unsafe HTML is accepted after sanitizing');
    $unsafeHashId = (string) ($unsafe['json']['note']['id'] ?? '');
    $createdHashIds[] = $unsafeHashId;
    $stmtUnsafe = $conn->prepare('SELECT title, content FROM notes WHERE hash_id = ?');
    $stmtUnsafe->bind_param('s', $unsafeHashId);
    $stmtUnsafe->execute();
    $storedUnsafe = fetch_assoc_from_stmt($stmtUnsafe);
    assert_true($storedUnsafe !== null && $storedUnsafe['title'] === 'Sanitize ' . $unique, 'the omitted group uses the web interface default group');
    assert_true(
        $storedUnsafe !== null
        && !str_contains($storedUnsafe['content'], '<script')
        && !str_contains($storedUnsafe['content'], 'onclick')
        && !str_contains($storedUnsafe['content'], 'javascript:'),
        'unsafe HTML elements and attributes are removed'
    );

    $oversized = api_request($testBaseUrl, $token, json_encode([
        'title' => 'Too large',
        'content_html' => str_repeat('x', 60001),
    ]));
    assert_true($oversized['status'] === 413, 'an oversized content payload returns 413');

    foreach ([$missingAuth, $wrongAuth, $wrongScheme, $invalidJson, $oversized] as $response) {
        assert_true(!str_contains($response['body'], $token), 'the API token is absent from error responses');
    }

    $get = request($testBaseUrl . '/api/notes', 'GET');
    assert_true($get['status'] === 405, 'non-POST methods return 405');

    $cookie = (string) getenv('NOTES_TEST_VALIDATION_COOKIE');
    if ($cookie === '') {
        $keys = @file(dirname(__DIR__) . '/login/validkeys.txt', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        $cookie = trim((string) ($keys[0] ?? ''));
    }
    assert_true($cookie !== '', 'a validation cookie is available for browser API checks');
    $headers = ['Cookie: validation=' . $cookie];
    foreach (['' => 410, '?limit=1' => 410, '?view=all' => 400, '?view[]=list' => 400, '?id=' => 400, '?id[]=x' => 400] as $query => $status) {
        $rejected = request($testBaseUrl . '/api.php' . $query, 'GET', null, $headers);
        assert_true(
            $rejected['status'] === $status && isset($rejected['json']['error'])
                && !isset($rejected['json']['notes']) && !isset($rejected['json']['content']),
            "GET api.php$query rejects the request without returning notes"
        );
    }
    foreach (['POST', 'PUT', 'DELETE'] as $method) {
        $invalid = request($testBaseUrl . '/api.php', $method, '{', [...$headers, 'Content-Type: application/json']);
        assert_true($invalid['status'] === 400 && ($invalid['json']['error'] ?? '') === 'Invalid JSON'
            && isset($invalid['json']['request_id']), "$method rejects malformed browser JSON");
    }
    foreach (['list' => 50, 'todos' => 20] as $view => $defaultLimit) {
        $url = $testBaseUrl . '/api.php?view=' . $view;
        $default = request($url, 'GET', null, $headers);
        assert_true(($default['json']['query']['limit'] ?? null) === $defaultLimit, "$view keeps its default limit");
        $invalid = request($url . '&limit=101', 'GET', null, $headers);
        assert_true($invalid['status'] === 400, "$view rejects oversized pages");
    }
    $list = request($testBaseUrl . '/api.php?view=list&limit=1', 'GET', null, $headers);
    assert_true(
        $list['status'] === 200 && is_array($list['json']['notes'] ?? null)
            && count($list['json']['notes']) <= 1 && !isset($list['json']['notes'][0]['content']),
        'the paginated browser API returns summaries'
    );

    $legacyHashId = substr(bin2hex(random_bytes(16)), 0, 22);
    $legacyCreate = request($testBaseUrl . '/api.php', 'POST', json_encode([
        'hash_id' => $legacyHashId,
        'title' => 'Legacy create ' . $unique,
        'content' => '<p>Browser save path</p>',
        'tags' => [],
        'is_pinned' => 0,
    ]), [
        'Cookie: validation=' . $cookie,
        'Content-Type: application/json',
    ]);
    $createdHashIds[] = $legacyHashId;
    assert_true(
        $legacyCreate['status'] === 200 && ($legacyCreate['json']['hash_id'] ?? '') === $legacyHashId,
        'the existing cookie-authenticated browser create path still works'
    );

    $logFile = (string) getenv('NOTES_TEST_LOG_FILE');
    if ($logFile !== '' && is_file($logFile)) {
        $log = (string) file_get_contents($logFile);
        assert_true(!str_contains($log, $token), 'the API token is absent from server logs');
    } else {
        echo "SKIP: NOTES_TEST_LOG_FILE was not provided; server-log token assertion skipped.\n";
    }
} finally {
    foreach (array_filter($createdHashIds) as $createdHashId) {
        $cleanup = $conn->prepare('DELETE FROM notes WHERE hash_id = ?');
        $cleanup->bind_param('s', $createdHashId);
        $cleanup->execute();
    }
    $conn->close();
}
