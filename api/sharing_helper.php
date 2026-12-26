<?php
// Value helpers for revocable public note links.

function generate_public_token(): string {
    return bin2hex(random_bytes(16));
}

function normalize_note_sharing(?array $note): ?array {
    if (!$note) return null;
    $note['is_published'] = (int)($note['is_published'] ?? 0);
    $note['public_token'] = $note['public_token'] ?? null;
    return $note;
}
