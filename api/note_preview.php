<?php
declare(strict_types=1);

function notes_list_plain_text(string $html): string {
    $withBlockSpacing = preg_replace(
        '/<\s*\/?\s*(?:address|article|aside|blockquote|br|div|dl|dt|dd|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|td|th|ul)\b[^>]*>/iu',
        ' ',
        $html
    );
    $plainText = html_entity_decode(
        strip_tags($withBlockSpacing ?? $html),
        ENT_QUOTES | ENT_HTML5,
        'UTF-8'
    );
    $plainText = preg_replace('/\s+/u', ' ', trim($plainText)) ?? '';

    return trim($plainText);
}

function notes_list_truncate_text(string $plainText, int $maxLength): string {
    if (function_exists('mb_strlen') && function_exists('mb_substr')) {
        return mb_strlen($plainText, 'UTF-8') > $maxLength
            ? rtrim(mb_substr($plainText, 0, $maxLength, 'UTF-8')) . '…'
            : $plainText;
    }

    // Never cut a UTF-8 character in half on hosts without mbstring.
    return preg_match('/^(.{' . $maxLength . '})./us', $plainText, $match)
        ? rtrim($match[1]) . '…'
        : $plainText;
}

function notes_list_preview(string $html, int $maxLength = 160): string {
    $plainText = notes_list_plain_text($html);
    return notes_list_truncate_text($plainText, $maxLength);
}
