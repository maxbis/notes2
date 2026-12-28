<?php
declare(strict_types=1);

// Run the real public entrypoint in isolated PHP processes. Rejected requests
// must finish before config.php/database.php is included (no database required).
$entrypoint = dirname(__DIR__) . '/public/api/notes.php';
function guard_request(array $server, array $params = [], string $readToken = 'read-placeholder', string $writeToken = 'write-placeholder'): array {
    global $entrypoint;
    $program = '$_SERVER = ' . var_export($server, true) . '; $_GET = ' . var_export($params, true) . ';'
        . 'putenv(' . var_export('NOTES_API_TOKEN=' . $writeToken, true) . ');'
        . 'putenv(' . var_export('NOTES_READ_API_TOKEN=' . $readToken, true) . ');'
        . 'ob_start(); register_shutdown_function(function () {'
        . '$body = ob_get_contents(); while (ob_get_level()) ob_end_clean();'
        . 'echo json_encode(["status" => http_response_code(), "body" => json_decode($body, true),'
        . '"database_loaded" => in_array(' . var_export(dirname(__DIR__) . '/config.php', true) . ', get_included_files())]); });'
        . 'require ' . var_export($entrypoint, true) . ';';
    $process = proc_open([PHP_BINARY, '-d', 'display_errors=0', '-r', $program], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    if (!is_resource($process)) throw new RuntimeException('Could not start PHP.');
    $output = stream_get_contents($pipes[1]);
    $errors = stream_get_contents($pipes[2]);
    fclose($pipes[1]); fclose($pipes[2]);
    $status = proc_close($process);
    if ($status !== 0 || $errors !== '') throw new RuntimeException('Guard subprocess failed.');
    return json_decode($output, true, 512, JSON_THROW_ON_ERROR);
}
$https = ['HTTPS' => 'on', 'REQUEST_METHOD' => 'GET', 'HTTP_AUTHORIZATION' => 'Bearer read-placeholder'];
foreach ([
    [array_replace($https, ['HTTPS' => 'off', 'HTTP_X_FORWARDED_PROTO' => 'https']), [], 400, 'https_required'],
    [array_replace($https, ['HTTP_AUTHORIZATION' => '']), ['q' => ['invalid']], 401, 'unauthorized'],
    [array_replace($https, ['HTTP_AUTHORIZATION' => 'Bearer write-placeholder']), [], 401, 'unauthorized'],
    [array_replace($https, ['REQUEST_METHOD' => 'POST']), [], 401, 'unauthorized'],
    [$https, ['limit' => '101'], 400, 'invalid_parameters'],
    [$https, ['cursor' => 'malformed'], 400, 'invalid_parameters'],
] as [$server, $params, $status, $code]) {
    $result = guard_request($server, $params);
    if ($result['status'] !== $status || $result['body']['error']['code'] !== $code || $result['database_loaded']) {
        throw new RuntimeException('Request did not fail safely before database configuration.');
    }
}
$same = guard_request(array_replace($https, ['REQUEST_METHOD' => 'POST']), [], 'read-placeholder', 'read-placeholder');
if ($same['status'] !== 500 || $same['database_loaded']) throw new RuntimeException('Identical tokens must disable writes.');
$readOnly = guard_request($https, ['limit' => '101'], 'read-placeholder', '');
if ($readOnly['status'] !== 400 || $readOnly['body']['error']['code'] !== 'invalid_parameters') {
    throw new RuntimeException('GET must authenticate independently of write configuration.');
}
$writeOnly = guard_request(array_replace($https, [
    'REQUEST_METHOD' => 'POST', 'HTTP_AUTHORIZATION' => 'Bearer write-placeholder',
]), [], '', 'write-placeholder');
if ($writeOnly['status'] !== 400 || $writeOnly['body']['error']['code'] !== 'invalid_content_type') {
    throw new RuntimeException('POST must authenticate independently of read configuration.');
}
echo "HTTPS, authentication ordering, token isolation and pre-database validation passed.\n";

require_once dirname(__DIR__) . '/api/external_notes.php';
require_once dirname(__DIR__) . '/api/external_notes_read.php';
$cursor = base64_encode(json_encode([1, '2026-01-02 12:00:00', 12345]));
$filters = ['text', ['example']];
$encrypted = notes_external_cursor($cursor, 'read-placeholder', $filters, true);
if (notes_external_cursor($encrypted, 'read-placeholder', $filters, false) !== $cursor
    || str_contains(base64_decode(strtr($encrypted, '-_', '+/')), '12345')) {
    throw new RuntimeException('Cursor round trip/privacy failed.');
}
foreach ([[$encrypted, 'rotated-placeholder', $filters], [$encrypted, 'read-placeholder', ['other', []]],
    ['A' . substr($encrypted, 1, -1) . 'B', 'read-placeholder', $filters]] as [$value, $token, $context]) {
    $rejected = false;
    try { notes_external_cursor($value, $token, $context, false); }
    catch (InvalidArgumentException $e) { $rejected = true; }
    if (!$rejected) throw new RuntimeException('Invalid cursor accepted.');
}
echo "Cursor round trip, privacy, rotation, filter binding and tampering checks passed.\n";
