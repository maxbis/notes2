-- MariaDB. Select the empty Notes database before installing..
CREATE TABLE IF NOT EXISTS notes (
    id INT NOT NULL AUTO_INCREMENT,
    hash_id VARCHAR(22) NOT NULL,
    public_token VARCHAR(64) DEFAULT NULL,
    is_published TINYINT(1) NOT NULL DEFAULT 0,
    title VARCHAR(120) NOT NULL,
    content TEXT NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    is_pinned TINYINT(1) NOT NULL DEFAULT 0,
    preview VARCHAR(161) DEFAULT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY hash_id (hash_id),
    UNIQUE KEY uq_notes_public_token (public_token),
    KEY idx_hash_id (hash_id),
    KEY idx_updated_at (updated_at),
    KEY idx_created_at (created_at),
    KEY idx_title_content (title, content(100)),
    KEY idx_notes_list (is_pinned, updated_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
    name VARCHAR(64) PRIMARY KEY,
    value TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS note_versions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    note_id INT NOT NULL,
    title VARCHAR(120) NOT NULL,
    content TEXT NOT NULL,
    tags JSON NOT NULL,
    source_version INT UNSIGNED NOT NULL,
    note_updated_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_note_versions_latest (note_id, created_at, id),
    CONSTRAINT fk_note_versions_note_id FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS note_tags (
    note_id INT NOT NULL,
    tag VARCHAR(64) NOT NULL,
    PRIMARY KEY (note_id, tag),
    KEY idx_note_tags_tag (tag),
    CONSTRAINT fk_note_tags_note_id
        FOREIGN KEY (note_id) REFERENCES notes(id)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
