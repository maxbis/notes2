<?php
// HTML sanitization for note content

// Placeholder used to preserve newlines inside <pre> and <code> across parse/serialize (PHP parser collapses \n).
const NOTES_PRE_NL_PLACEHOLDER = "\u{E000}";

function sanitize_note_html($html, $allowedTags, $allowedAttrsByTag, $forbiddenTags) {
    if (!is_string($html) || $html === '') return '';

    $placeholder = NOTES_PRE_NL_PLACEHOLDER;

    // Pre-process: replace newlines inside <pre> and <code> with placeholder so the parser does not collapse them.
    // Nested <pre> inside <pre> is not supported; same for <code>. Acceptable for typical note content.
    $html = preg_replace_callback('/(<pre\b[^>]*>)(.*?)(<\/pre>)/s', function ($m) use ($placeholder) {
        return $m[1] . str_replace(["\r\n", "\n", "\r"], $placeholder, $m[2]) . $m[3];
    }, $html);
    $html = preg_replace_callback('/(<code\b[^>]*>)(.*?)(<\/code>)/s', function ($m) use ($placeholder) {
        return $m[1] . str_replace(["\r\n", "\n", "\r"], $placeholder, $m[2]) . $m[3];
    }, $html);

    // DOMDocument is picky; keep errors internal.
    $prev = libxml_use_internal_errors(true);
    libxml_clear_errors();

    $dom = new DOMDocument('1.0', 'UTF-8');
    $dom->formatOutput = false;
    $dom->preserveWhiteSpace = true;

    // Wrap in a root container so we can extract the sanitized innerHTML easily.
    $wrapped = '<div id="__notes_root__">' . $html . '</div>';
    $flags = 0;
    if (defined('LIBXML_HTML_NOIMPLIED')) $flags |= LIBXML_HTML_NOIMPLIED;
    if (defined('LIBXML_HTML_NODEFDTD')) $flags |= LIBXML_HTML_NODEFDTD;

    // Hint encoding to avoid mojibake.
    $dom->loadHTML('<?xml encoding="utf-8" ?>' . $wrapped, $flags);

    $root = $dom->getElementById('__notes_root__');
    if (!$root) {
        libxml_clear_errors();
        libxml_use_internal_errors($prev);
        // Fallback: if parsing failed, treat as plain text (restore placeholder so we don't leak it).
        return htmlspecialchars(str_replace($placeholder, "\n", $html), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    $allowedSet = array_fill_keys(array_map('strtolower', $allowedTags), true);
    // Extend the shared allowlist with editor-specific markup.
    $allowedSet['small'] = true;
    $allowedSet['span'] = true;
    $forbiddenSet = array_fill_keys(array_map('strtolower', $forbiddenTags), true);
    $indentClassTags = array_fill_keys(['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre', 'td', 'th'], true);
    $allowedStaticClasses = [
        'ul' => ['todo-list' => true],
        'li' => ['todo-item' => true],
        'span' => ['todo-checkbox' => true],
    ];
    $todoAllowedAttrsByTag = [
        'ul' => ['class'],
        'li' => ['class', 'data-todo-id', 'data-todo-created-at', 'data-todo-completed-at', 'data-todo-completed-label'],
        'span' => ['class', 'contenteditable', 'role', 'tabindex', 'aria-checked'],
    ];
    $isSafeHref = static function ($value) {
        $href = trim((string)$value);
        if ($href === '') return false;
        if ($href[0] === '#' || $href[0] === '/') return true;
        return preg_match('/^(https?:|mailto:|tel:)/i', $href) === 1;
    };

    $sanitizeNode = function ($node) use (&$sanitizeNode, $allowedSet, $allowedAttrsByTag, $forbiddenSet, $dom, $placeholder, $isSafeHref, $indentClassTags, $allowedStaticClasses, $todoAllowedAttrsByTag) {
        if (!$node) return;

        // Remove comments
        if ($node->nodeType === XML_COMMENT_NODE) {
            if ($node->parentNode) $node->parentNode->removeChild($node);
            return;
        }

        if ($node->nodeType !== XML_ELEMENT_NODE) {
            // Text nodes etc are kept as-is.
            return;
        }

        $tag = strtolower($node->nodeName);

        // <br> inside <pre> or <code>: replace with newline placeholder so it survives and is restored as \n later.
        if ($tag === 'br') {
            $p = $node->parentNode;
            while ($p && $p->nodeType === XML_ELEMENT_NODE) {
                $parentTag = strtolower($p->nodeName);
                if ($parentTag === 'pre' || $parentTag === 'code') {
                    $textNode = $dom->createTextNode($placeholder);
                    $node->parentNode->replaceChild($textNode, $node);
                    return;
                }
                $p = $p->parentNode;
            }
        }

        // Remove dangerous tags entirely (including their children).
        if (isset($forbiddenSet[$tag])) {
            if ($node->parentNode) $node->parentNode->removeChild($node);
            return;
        }

        // If tag not allowed: unwrap (keep children/text).
        if (!isset($allowedSet[$tag])) {
            $parent = $node->parentNode;
            if ($parent) {
                while ($node->firstChild) {
                    $parent->insertBefore($node->firstChild, $node);
                }
                $parent->removeChild($node);
            }
            return;
        }

        // Allowed tag: strip attributes unless allowlisted.
        $allowedAttrs = [];
        if (isset($allowedAttrsByTag[$tag]) && is_array($allowedAttrsByTag[$tag])) {
            foreach ($allowedAttrsByTag[$tag] as $a) {
                $allowedAttrs[strtolower($a)] = true;
            }
        }
        foreach ($todoAllowedAttrsByTag[$tag] ?? [] as $a) {
            $allowedAttrs[strtolower($a)] = true;
        }

        if ($node->hasAttributes()) {
            // Snapshot attributes first (live list).
            $toRemove = [];
            foreach ($node->attributes as $attr) {
                $name = strtolower($attr->nodeName);

                // Never allow event handlers or inline styles.
                if (strncmp($name, 'on', 2) === 0 || $name === 'style') {
                    $toRemove[] = $attr->nodeName;
                    continue;
                }

                if (!isset($allowedAttrs[$name])) {
                    $toRemove[] = $attr->nodeName;
                    continue;
                }

                // Column sizing is percentage-only; do not allow arbitrary CSS.
                if ($tag === 'col' && $name === 'width') {
                    $value = (string)$attr->nodeValue;
                    $width = (float)substr($value, 0, -1);
                    if (preg_match('/^(?:\d{1,2}(?:\.\d{1,2})?|100(?:\.0{1,2})?)%$/D', $value) !== 1 || $width <= 0 || $width > 100) {
                        $toRemove[] = $attr->nodeName;
                    } else {
                        $node->setAttribute('width', (string)$width . '%');
                    }
                    continue;
                }

                if ($tag === 'a' && $name === 'href' && !$isSafeHref($attr->nodeValue)) {
                    $toRemove[] = $attr->nodeName;
                    continue;
                }

                if ($tag === 'code' && $name === 'class') {
                    $classes = preg_split('/\s+/', trim((string)$attr->nodeValue)) ?: [];
                    $classes = array_values(array_filter($classes, static function ($className) {
                        return preg_match('/^language-[a-z0-9_-]+$/i', $className) === 1;
                    }));
                    if (!$classes) {
                        $toRemove[] = $attr->nodeName;
                    } else {
                        $node->setAttribute($attr->nodeName, implode(' ', $classes));
                    }
                    continue;
                }

                if ($name === 'class') {
                    $classes = preg_split('/\s+/', trim((string)$attr->nodeValue)) ?: [];
                    $classes = array_values(array_filter($classes, static function ($className) use ($tag, $indentClassTags, $allowedStaticClasses) {
                        if (isset($allowedStaticClasses[$tag][$className])) return true;
                        return isset($indentClassTags[$tag])
                            && preg_match('/^indent-[1-4]$/', $className) === 1;
                    }));
                    if (!$classes) {
                        $toRemove[] = $attr->nodeName;
                    } else {
                        $node->setAttribute($attr->nodeName, implode(' ', $classes));
                    }
                    continue;
                }

                if ($name === 'data-todo-id') {
                    if (preg_match('/^[a-z0-9-]{8,64}$/i', (string)$attr->nodeValue) !== 1) {
                        $toRemove[] = $attr->nodeName;
                    }
                    continue;
                }

                if ($name === 'data-todo-created-at' || $name === 'data-todo-completed-at') {
                    if (preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/', (string)$attr->nodeValue) !== 1) {
                        $toRemove[] = $attr->nodeName;
                    }
                    continue;
                }

                if ($name === 'data-todo-completed-label') {
                    $label = trim((string)$attr->nodeValue);
                    if ($label === '' || strlen($label) > 100) {
                        $toRemove[] = $attr->nodeName;
                    }
                    continue;
                }

                if ($name === 'contenteditable' && strtolower((string)$attr->nodeValue) !== 'false') {
                    $toRemove[] = $attr->nodeName;
                    continue;
                }

                if ($name === 'role' && strtolower((string)$attr->nodeValue) !== 'checkbox') {
                    $toRemove[] = $attr->nodeName;
                    continue;
                }

                if ($name === 'tabindex' && (string)$attr->nodeValue !== '0') {
                    $toRemove[] = $attr->nodeName;
                    continue;
                }

                if ($name === 'aria-checked' && !in_array(strtolower((string)$attr->nodeValue), ['true', 'false'], true)) {
                    $toRemove[] = $attr->nodeName;
                    continue;
                }

                // Normalize numeric attributes
                if ($name === 'colspan' || $name === 'rowspan') {
                    $val = preg_replace('/[^0-9]/', '', (string)$attr->nodeValue);
                    if ($val === '') {
                        $toRemove[] = $attr->nodeName;
                    } else {
                        $node->setAttribute($attr->nodeName, $val);
                    }
                }
            }
            foreach ($toRemove as $attrName) {
                $node->removeAttribute($attrName);
            }
        }

        // Recurse into children (snapshot first, because we may modify DOM).
        $children = [];
        foreach ($node->childNodes as $child) $children[] = $child;
        foreach ($children as $child) $sanitizeNode($child);
    };

    // Sanitize children of root wrapper.
    $rootChildren = [];
    foreach ($root->childNodes as $child) $rootChildren[] = $child;
    foreach ($rootChildren as $child) $sanitizeNode($child);

    // Extract sanitized inner HTML of root.
    $out = '';
    foreach ($root->childNodes as $child) {
        $out .= $dom->saveHTML($child);
    }

    // Restore newlines inside <pre> and <code> (and br→placeholder we inserted).
    $out = str_replace($placeholder, "\n", $out);

    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    return $out;
}
