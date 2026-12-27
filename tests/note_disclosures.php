<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../api/config.php';
require_once __DIR__ . '/../api/sanitize.php';

function verify_disclosure(bool $ok, string $test): void {
    if (!$ok) throw new RuntimeException($test);
    fwrite(STDOUT, "PASS: $test\n");
}

foreach (range(1, 6) as $level) {
    $html = '<details open><summary><h' . $level . '><em>Heading</em></h' . $level . '></summary><p>Body</p></details>';
    verify_disclosure(sanitize_note_html($html, $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS) === $html, 'Save preserves heading level ' . $level . ' inside summary');
}

$code = "server {\n    listen 443 ssl http2;\n    listen 80;\n}";
foreach (['', ' open'] as $open) {
    $html = '<details' . $open . ' onclick="bad()" ontoggle="bad()" style="display:none">'
        . '<summary onmouseover="bad()">Virtual Host (qqq.ovh) code</summary>'
        . '<pre><code class="language-nginx">' . $code . '</code></pre>'
        . '<script>bad()</script></details>';
    $saved = sanitize_note_html($html, $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS);
    $dom = new DOMDocument();
    @$dom->loadHTML($saved);
    $details = $dom->getElementsByTagName('details')->item(0);
    verify_disclosure($details !== null, 'Save preserves details');
    verify_disclosure($details->hasAttribute('open') === ($open !== ''), 'Save preserves expanded/collapsed state');
    verify_disclosure($details->getElementsByTagName('summary')->item(0)?->textContent === 'Virtual Host (qqq.ovh) code', 'Save preserves summary');
    verify_disclosure($details->getElementsByTagName('code')->item(0)?->textContent === $code, 'Save preserves nested code and newlines');
    verify_disclosure(!(new DOMXPath($dom))->query('//script | //@onclick | //@ontoggle | //@onmouseover | //@style')->length, 'Save strips unsafe content');
    verify_disclosure(sanitize_note_html($saved, $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS) === $saved, 'Repeated saves preserve disclosure');
}
