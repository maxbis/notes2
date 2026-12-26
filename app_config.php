<?php
declare(strict_types=1);

// Public editor URL. Deployments can override $baseUrl in config.php.
$baseUrl ??= 'https://notes.qool.ovh';

if (in_array(strtolower($_SERVER['SERVER_NAME'] ?? ''), ['localhost', '127.0.0.1', '::1', '[::1]'], true)) {
    $https = strtolower($_SERVER['HTTPS'] ?? '');
    $port = (int) ($_SERVER['SERVER_PORT'] ?? 0);
    $secure = ($https !== '' && $https !== 'off') || $port === 443;
    $baseUrl = $secure ? 'https://localhost' : 'http://localhost';
    if ($port > 0 && $port !== ($secure ? 443 : 80)) {
        $baseUrl .= ':' . $port;
    }
}
