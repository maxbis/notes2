<?php
// API configuration: allowed HTML tags and attributes

$ALLOWED_TAGS = [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'p', 'br', 'b', 'i', 'strong', 'em', 'u',
    'li', 'ol', 'ul',
    'blockquote', 'hr',
    'pre', 'code',
    'details', 'summary',
    'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'th', 'tr', 'td',
    'div',
    'a'
];

// Per-tag attribute allowlist. Anything else is stripped (including any on* handlers).
// Adjust this map as needed.
$ALLOWED_ATTRS_BY_TAG = [
    // Tables
    'td' => ['colspan', 'rowspan', 'class'],
    'th' => ['colspan', 'rowspan', 'class'],
    'tr' => [],
    'table' => [],
    'caption' => [],
    'colgroup' => [],
    'col' => ['width'],
    'thead' => [],
    'tbody' => [],
    'tfoot' => [],

    // Text/blocks (default: no attrs)
    'div' => ['class'],
    'p' => ['class'],
    'h1' => ['class'],
    'h2' => ['class'],
    'h3' => ['class'],
    'h4' => ['class'],
    'h5' => ['class'],
    'h6' => ['class'],
    'b' => [],
    'i' => [],
    'strong' => [],
    'em' => [],
    'u' => [],
    'ol' => [],
    'ul' => [],
    'li' => ['class'],
    'blockquote' => ['class'],
    'hr' => [],
    'pre' => ['class'],
    'code' => ['class'],
    'details' => ['open'],
    'summary' => [],
    'a' => ['href'],
];

$FORBIDDEN_TAGS = [
    // Dangerous / irrelevant for notes
    'script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base',
    'form', 'input', 'button', 'textarea', 'select', 'option',
    'svg', 'math',
];
