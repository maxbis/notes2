<?php
declare(strict_types=1);

/**
 * Load NOTES_API_TOKEN from a project-root .env file when the process
 * environment does not already provide it.
 *
 * Only this one variable is read; this is intentionally not a general dotenv
 * implementation. The file may be owner- or group-readable, but never
 * world-readable.
 */
function notes_load_api_token_from_dotenv(string $projectRoot): bool
{
    $existing = getenv('NOTES_API_TOKEN');
    if (is_string($existing) && $existing !== '') {
        return true;
    }

    $path = rtrim($projectRoot, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . '.env';
    if (!is_file($path)) {
        return false;
    }
    if (!is_readable($path)) {
        throw new RuntimeException('The Notes .env file is not readable.');
    }

    $permissions = fileperms($path);
    if ($permissions !== false && ($permissions & 0007) !== 0) {
        throw new RuntimeException('The Notes .env file must not be world-readable.');
    }

    $lines = file($path, FILE_IGNORE_NEW_LINES);
    if ($lines === false) {
        throw new RuntimeException('The Notes .env file could not be read.');
    }

    $token = null;
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#')) {
            continue;
        }
        if (preg_match('/^(?:export\s+)?NOTES_API_TOKEN\s*=\s*(.*)$/', $line, $matches) !== 1) {
            continue;
        }
        if ($token !== null) {
            throw new RuntimeException('NOTES_API_TOKEN is defined more than once in .env.');
        }

        $value = trim($matches[1]);
        if (strlen($value) >= 2) {
            $first = $value[0];
            $last = $value[strlen($value) - 1];
            if (($first === '"' && $last === '"') || ($first === "'" && $last === "'")) {
                $value = substr($value, 1, -1);
            }
        }
        if ($value === '' || preg_match('/\s/', $value) === 1) {
            throw new RuntimeException('NOTES_API_TOKEN in .env must be a non-empty value without whitespace.');
        }
        $token = $value;
    }

    if ($token === null) {
        return false;
    }

    if (!putenv('NOTES_API_TOKEN=' . $token)) {
        throw new RuntimeException('NOTES_API_TOKEN could not be loaded into the process environment.');
    }
    return true;
}
