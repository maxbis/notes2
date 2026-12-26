<?php
declare(strict_types=1);

function check_base_url(string $serverName, int $port, string $https, string $expected, ?string $baseUrl = null): void
{
    $_SERVER['SERVER_NAME'] = $serverName;
    $_SERVER['SERVER_PORT'] = (string) $port;
    $_SERVER['HTTPS'] = $https;
    require dirname(__DIR__) . '/app_config.php';
    if ($baseUrl !== $expected) {
        throw new RuntimeException("Expected $expected, got $baseUrl");
    }
}

check_base_url('localhost', 80, 'off', 'http://localhost', 'https://example.org');
check_base_url('127.0.0.1', 8765, '', 'http://localhost:8765');
check_base_url('::1', 443, 'on', 'https://localhost');
check_base_url('localhost', 8443, 'on', 'https://localhost:8443');
check_base_url('~^(?<site>[a-z0-9-]+)\.qool\.ovh$', 443, 'on', 'https://notes.qool.ovh');
check_base_url('localhost.example.org', 443, 'on', 'https://example.org', 'https://example.org');
echo "Base URL tests passed.\n";
