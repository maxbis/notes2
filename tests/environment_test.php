<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/api/environment.php';

function assert_environment(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
    echo "PASS: {$message}\n";
}

$testRoot = sys_get_temp_dir() . '/notes-env-' . bin2hex(random_bytes(6));
if (!mkdir($testRoot, 0700)) {
    throw new RuntimeException('Could not create environment test directory.');
}
$envPath = $testRoot . '/.env';

try {
    putenv('NOTES_API_TOKEN');
    assert_environment(
        notes_load_api_token_from_dotenv($testRoot) === false,
        'a missing .env leaves the token unset'
    );

    file_put_contents($envPath, "# Notes API\nNOTES_API_TOKEN=dotenv-test-token\n");
    chmod($envPath, 0600);
    assert_environment(
        notes_load_api_token_from_dotenv($testRoot) === true
        && getenv('NOTES_API_TOKEN') === 'dotenv-test-token',
        'the token is loaded from a protected .env file'
    );

    putenv('NOTES_API_TOKEN=process-token');
    file_put_contents($envPath, "NOTES_API_TOKEN=dotenv-token\n");
    assert_environment(
        notes_load_api_token_from_dotenv($testRoot) === true
        && getenv('NOTES_API_TOKEN') === 'process-token',
        'an existing process environment token takes precedence'
    );

    putenv('NOTES_READ_API_TOKEN');
    file_put_contents($envPath, "export NOTES_READ_API_TOKEN='read-placeholder'\nIGNORED_VARIABLE=secret\n");
    assert_environment(notes_load_api_token_from_dotenv($testRoot, 'NOTES_READ_API_TOKEN')
        && getenv('NOTES_READ_API_TOKEN') === 'read-placeholder'
        && getenv('NOTES_API_TOKEN') === 'process-token'
        && getenv('IGNORED_VARIABLE') === false, 'read token loads independently and unrelated variables are ignored');
    file_put_contents($envPath, "NOTES_READ_API_TOKEN=other-placeholder\n");
    assert_environment(notes_load_api_token_from_dotenv($testRoot, 'NOTES_READ_API_TOKEN')
        && getenv('NOTES_READ_API_TOKEN') === 'read-placeholder', 'read process token takes precedence');
    foreach (["NOTES_READ_API_TOKEN=one\nNOTES_READ_API_TOKEN=two\n", "NOTES_READ_API_TOKEN=\n", "NOTES_READ_API_TOKEN='white space'\n"] as $invalid) {
        putenv('NOTES_READ_API_TOKEN');
        file_put_contents($envPath, $invalid);
        $rejected = false;
        try { notes_load_api_token_from_dotenv($testRoot, 'NOTES_READ_API_TOKEN'); }
        catch (RuntimeException $e) { $rejected = true; }
        assert_environment($rejected, 'invalid or duplicate read token is rejected');
    }
    putenv('NOTES_API_TOKEN');
    chmod($envPath, 0644);
    $insecureRejected = false;
    try {
        notes_load_api_token_from_dotenv($testRoot);
    } catch (RuntimeException $e) {
        $insecureRejected = str_contains($e->getMessage(), 'world-readable');
    }
    assert_environment($insecureRejected, 'a world-readable .env file is rejected');
} finally {
    putenv('NOTES_READ_API_TOKEN');
    putenv('NOTES_API_TOKEN');
    if (is_file($envPath)) {
        unlink($envPath);
    }
    rmdir($testRoot);
}
