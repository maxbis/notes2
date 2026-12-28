<?php
declare(strict_types=1);

const NOTES_EXTERNAL_API_MAX_REQUEST_BYTES = 131072;
const NOTES_EXTERNAL_API_MAX_CONTENT_BYTES = 60000;
const NOTES_EXTERNAL_API_MAX_TITLE_CHARS = 120;
const NOTES_EXTERNAL_API_MAX_GROUP_CHARS = 40;
const NOTES_EXTERNAL_API_DEFAULT_GROUP = 'Other';

require_once __DIR__ . '/environment.php';

/** @param array<string, mixed> $extra */
function notes_external_error(int $status, string $code, string $message, array $extra = []): never
{
    if (ob_get_level() > 0) {
        @ob_clean();
    }
    http_response_code($status);
    header('Content-Type: application/json; charset=UTF-8');
    echo json_encode([
        'ok' => false,
        'error' => array_merge(['code' => $code, 'message' => $message], $extra),
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function notes_external_is_https(): bool
{
    $https = strtolower((string) ($_SERVER['HTTPS'] ?? ''));
    return $https !== '' && $https !== 'off' || (int) ($_SERVER['SERVER_PORT'] ?? 0) === 443;
}

function notes_external_authorization_header(): string
{
    if (isset($_SERVER['HTTP_AUTHORIZATION'])) {
        return trim((string) $_SERVER['HTTP_AUTHORIZATION']);
    }
    if (function_exists('getallheaders')) {
        foreach (getallheaders() as $name => $value) {
            if (strcasecmp((string) $name, 'Authorization') === 0) {
                return trim((string) $value);
            }
        }
    }
    return '';
}

function notes_external_string_length(string $value): int
{
    return function_exists('mb_strlen') ? mb_strlen($value, 'UTF-8') : strlen($value);
}

function notes_external_note_url(string $baseUrl, string $hashId): string
{
    return rtrim($baseUrl, '/') . '/app.php?note=' . rawurlencode($hashId);
}

function handle_external_notes_request(): void
{
    global $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS;

    header('Cache-Control: no-store, private');
    header('Pragma: no-cache');
    header('Vary: Authorization');

    if (!notes_external_is_https()) {
        notes_external_error(400, 'https_required', 'This endpoint requires HTTPS.');
    }

    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if (!in_array($method, ['GET', 'POST'], true)) {
        header('Allow: GET, POST');
        notes_external_error(405, 'method_not_allowed', 'Only GET and POST are allowed.');
    }

    $tokenName = $method === 'GET' ? 'NOTES_READ_API_TOKEN' : 'NOTES_API_TOKEN';
    notes_load_api_token_from_dotenv(dirname(__DIR__), $tokenName);
    $expectedToken = getenv($tokenName);
    if (!is_string($expectedToken) || $expectedToken === '') {
        notes_external_error(500, 'api_not_configured', 'The requested notes API is not configured.');
    }

    // Fail closed if configuration accidentally gives the read token write authority.
    if ($method === 'POST') {
        try {
            notes_load_api_token_from_dotenv(dirname(__DIR__), 'NOTES_READ_API_TOKEN');
        } catch (RuntimeException $e) {
            // An absent or invalid optional read configuration must not break
            // the existing write API. GET still fails closed on that config.
        }
        $readToken = getenv('NOTES_READ_API_TOKEN');
        if (is_string($readToken) && $readToken !== '' && hash_equals($expectedToken, $readToken)) {
            notes_external_error(500, 'api_not_configured', 'The requested notes API is not configured.');
        }
    }

    $authorization = notes_external_authorization_header();
    if (preg_match('/^Bearer ([^\s]+)$/', $authorization, $matches) !== 1
        || !hash_equals($expectedToken, $matches[1])) {
        notes_external_error(401, 'unauthorized', 'Invalid or missing API token.');
    }

    if ($method === 'GET') {
        require_once __DIR__ . '/external_notes_read.php';
        notes_external_read($expectedToken);
        return;
    }

    $contentType = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
    if ($contentType !== 'application/json') {
        notes_external_error(400, 'invalid_content_type', 'Content-Type must be application/json.');
    }

    $declaredLength = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($declaredLength > NOTES_EXTERNAL_API_MAX_REQUEST_BYTES) {
        notes_external_error(413, 'payload_too_large', 'Request payload is too large.');
    }

    $rawBody = file_get_contents('php://input', false, null, 0, NOTES_EXTERNAL_API_MAX_REQUEST_BYTES + 1);
    if ($rawBody === false) {
        notes_external_error(400, 'invalid_request', 'Could not read the request body.');
    }
    if (strlen($rawBody) > NOTES_EXTERNAL_API_MAX_REQUEST_BYTES) {
        notes_external_error(413, 'payload_too_large', 'Request payload is too large.');
    }

    try {
        $data = json_decode($rawBody, true, 32, JSON_THROW_ON_ERROR);
    } catch (JsonException $e) {
        notes_external_error(400, 'invalid_json', 'Request body must contain valid JSON.');
    }
    if (!is_array($data) || array_is_list($data)) {
        notes_external_error(400, 'invalid_json', 'Request body must be a JSON object.');
    }

    $unknownFields = array_values(array_diff(array_keys($data), ['title', 'content_html', 'group']));
    if ($unknownFields !== []) {
        notes_external_error(400, 'unknown_fields', 'Request contains unknown fields.');
    }

    $title = $data['title'] ?? null;
    if (!is_string($title) || trim($title) === '') {
        notes_external_error(400, 'validation_error', 'title is required and must be a non-empty string.');
    }
    $title = trim($title);
    if (notes_external_string_length($title) > NOTES_EXTERNAL_API_MAX_TITLE_CHARS) {
        notes_external_error(400, 'validation_error', 'title is too long.');
    }

    $contentHtml = $data['content_html'] ?? null;
    if (!is_string($contentHtml) || trim($contentHtml) === '') {
        notes_external_error(400, 'validation_error', 'content_html is required and must be a non-empty string.');
    }
    if (strlen($contentHtml) > NOTES_EXTERNAL_API_MAX_CONTENT_BYTES) {
        notes_external_error(413, 'payload_too_large', 'content_html is too large.');
    }

    $group = $data['group'] ?? NOTES_EXTERNAL_API_DEFAULT_GROUP;
    if (!is_string($group) || trim($group) === '') {
        notes_external_error(400, 'validation_error', 'group must be a non-empty string when provided.');
    }
    $group = trim($group);
    if (notes_external_string_length($group) > NOTES_EXTERNAL_API_MAX_GROUP_CHARS
        || preg_match('/^[\p{L}\p{N}][\p{L}\p{N} _-]*(?:\.[\p{L}\p{N}][\p{L}\p{N} _-]*)?$/u', $group) !== 1) {
        notes_external_error(400, 'validation_error', 'group contains unsupported characters or is too long.');
    }
    if (strcasecmp($group, NOTES_EXTERNAL_API_DEFAULT_GROUP) === 0) {
        $group = NOTES_EXTERNAL_API_DEFAULT_GROUP;
    }

    $storedTitle = strcasecmp($group, NOTES_EXTERNAL_API_DEFAULT_GROUP) === 0
        ? $title
        : $group . '. ' . $title;
    if (notes_external_string_length($storedTitle) > NOTES_EXTERNAL_API_MAX_TITLE_CHARS) {
        notes_external_error(400, 'validation_error', 'The combined group and title are too long.');
    }

    require_once dirname(__DIR__) . '/config.php';
    require dirname(__DIR__) . '/app_config.php';
    require_once __DIR__ . '/error_handler.php';
    require_once __DIR__ . '/database.php';
    require_once __DIR__ . '/config.php';
    require_once __DIR__ . '/note_create.php';

    try {
        $conn = getDBConnection();
        $note = create_note($conn, [
            'title' => $storedTitle,
            'content' => $contentHtml,
        ], false);
        $conn->close();
    } catch (Throwable $e) {
        // Keep diagnostics server-side; never include request headers or payloads.
        error_log('Notes external API failure [' . get_class($e) . ']: ' . $e->getMessage());
        notes_external_error(500, 'internal_error', 'Internal Server Error.');
    }

    http_response_code(201);
    header('Content-Type: application/json; charset=UTF-8');
    echo json_encode([
        'ok' => true,
        'note' => [
            'id' => (string) $note['hash_id'],
            'title' => $title,
            'group' => $group,
            'url' => notes_external_note_url($baseUrl, (string) $note['hash_id']),
        ],
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}
