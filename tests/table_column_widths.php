<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/../api/config.php';
require_once __DIR__ . '/../api/sanitize.php';

function check_column_width(bool $ok, string $test): void {
    if (!$ok) throw new RuntimeException($test);
    echo "PASS: $test\n";
}
function save_table_width_html(string $html): string {
    global $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS;
    return sanitize_note_html($html, $ALLOWED_TAGS, $ALLOWED_ATTRS_BY_TAG, $FORBIDDEN_TAGS);
}
$table = '<table><caption>Example</caption><colgroup><col><col width="30%"><col></colgroup>'
    . '<thead><tr><th>A</th><th><strong>B</strong></th><th>C</th></tr></thead>'
    . '<tbody><tr><td>One</td><td>Two</td><td>Three</td></tr></tbody>'
    . '<tfoot><tr><td>End</td><td>More</td><td>Last</td></tr></tfoot></table>';
check_column_width(save_table_width_html($table) === $table, 'Save preserves column percentages, automatic columns, caption, rows, and markup');
check_column_width(save_table_width_html(save_table_width_html($table)) === $table, 'Repeated saves preserve exact column markup');
foreach (['0.01%' => '0.01%', '33.33%' => '33.33%', '30.00%' => '30%', '100.00%' => '100%'] as $input => $expected) {
    check_column_width(str_contains(save_table_width_html(str_replace('30%', $input, $table)), 'width="' . $expected . '"'), 'Valid percentage survives saving: ' . $input);
}
foreach (['0%', '-1%', '100.01%', '101%', '10px', '1e2%', '33.333%', '30%;color:red', 'url(javascript:bad())', "30%\n"] as $input) {
    $saved = save_table_width_html(str_replace('30%', $input, $table));
    check_column_width(!str_contains($saved, 'width='), 'Save strips invalid percentage: ' . trim($input));
}
$saved = save_table_width_html('<table onclick="bad()" style="width:1px"><colgroup style="display:none"><col width="30%" style="background:url(bad)" onclick="bad()"></colgroup><tbody><tr><th width="90%">Header</th></tr></tbody></table>');
check_column_width(str_contains($saved, '<col width="30%">') && !str_contains($saved, 'style=') && !str_contains($saved, 'onclick=') && !str_contains($saved, '<th width='), 'Only safe column percentages survive; table/cell widths, inline CSS, and event handlers stay disallowed');
