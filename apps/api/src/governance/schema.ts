/**
 * Phase 2 MySQL 8 经验治理子系统的建表 DDL 定义集合。
 *
 * 涵盖站点世代指针、逻辑经验与内容版本、投稿候选池、不可变发布快照、
 * 15 分钟分发凭据、去重核验与日维度统计、操作审计及 Transactional Outbox 事件表。
 */

// 发布清单用单独表保存。同一经验可以有多个版本，每次发布固定引用其中一个。
export const governanceSchema = [
  `CREATE TABLE IF NOT EXISTS experience_sites (
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    generation INT UNSIGNED NOT NULL DEFAULT 0,
    current_release CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS governed_experiences (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    kind VARCHAR(16) NOT NULL,
    paused_reason VARCHAR(200) NULL,
    FOREIGN KEY (site) REFERENCES experience_sites(site),
    INDEX by_site (site, kind)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS governed_versions (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    experience_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    schema_version SMALLINT UNSIGNED NOT NULL,
    imported_expires_at BIGINT UNSIGNED NULL,
    payload JSON NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    FOREIGN KEY (experience_id) REFERENCES governed_experiences(id),
    UNIQUE KEY by_digest (experience_id, digest),
    UNIQUE KEY owned_version (experience_id, id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS experience_candidates (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    source ENUM('legacy', 'public') NOT NULL,
    status ENUM('pending', 'approved', 'rejected', 'expired') NOT NULL DEFAULT 'pending',
    received_at BIGINT UNSIGNED NOT NULL,
    reviewed_at BIGINT UNSIGNED NULL,
    FOREIGN KEY (site) REFERENCES experience_sites(site),
    FOREIGN KEY (version_id) REFERENCES governed_versions(id),
    INDEX review_queue (site, status, received_at)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS experience_candidate_votes (
    candidate_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    source_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    install_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    observed_at BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (candidate_id, source_hash),
    UNIQUE KEY by_install (candidate_id, install_hash),
    FOREIGN KEY (candidate_id) REFERENCES experience_candidates(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS catalog_releases (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    generation INT UNSIGNED NOT NULL,
    action ENUM('import', 'publish', 'pause', 'restore', 'rollback') NOT NULL,
    based_on CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    FOREIGN KEY (site) REFERENCES experience_sites(site),
    UNIQUE KEY release_generation (site, generation)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS catalog_release_entries (
    release_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    experience_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    position SMALLINT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (release_id, experience_id),
    UNIQUE KEY release_position (release_id, position),
    FOREIGN KEY (release_id) REFERENCES catalog_releases(id),
    FOREIGN KEY (experience_id, version_id) REFERENCES governed_versions(experience_id, id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS experience_distributions (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    experience_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    install_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    FOREIGN KEY (experience_id, version_id) REFERENCES governed_versions(experience_id, id),
    INDEX expires (expires_at)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS governed_outcomes (
    distribution_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    version_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    outcome ENUM('matched', 'mismatch') NOT NULL,
    observed_at BIGINT UNSIGNED NOT NULL,
    FOREIGN KEY (version_id) REFERENCES governed_versions(id),
    INDEX recent_outcome (version_id, observed_at)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS governance_audit (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    actor VARCHAR(80) NOT NULL,
    action VARCHAR(24) NOT NULL,
    target_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    reason VARCHAR(200) NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    INDEX site_history (site, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS experience_outbox (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    kind ENUM('catalog-refresh', 'outcome') NOT NULL,
    subject_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payload JSON NOT NULL,
    ready_at BIGINT UNSIGNED NOT NULL,
    lease_until BIGINT UNSIGNED NULL,
    attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    finished_at BIGINT UNSIGNED NULL,
    failed_at BIGINT UNSIGNED NULL,
    UNIQUE KEY event_identity (kind, subject_id),
    INDEX ready_events (finished_at, failed_at, ready_at, id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS experience_outcome_daily (
    version_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    utc_day INT UNSIGNED NOT NULL,
    matched BIGINT UNSIGNED NOT NULL DEFAULT 0,
    mismatch BIGINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (version_id, utc_day),
    FOREIGN KEY (version_id) REFERENCES governed_versions(id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS arrival_hints (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    lookup_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    area ENUM('main', 'navigation', 'complementary', 'page') NOT NULL,
    source_trial CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    observed_at BIGINT UNSIGNED NOT NULL,
    paused_reason VARCHAR(200) NULL,
    INDEX by_lookup (site, lookup_key, observed_at),
    INDEX by_site_age (site, observed_at)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS arrival_outcomes (
    trial_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    hint_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    site VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    observed_at BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (trial_id, hint_id),
    INDEX by_site (site, observed_at),
    INDEX by_age (observed_at)
  ) ENGINE=InnoDB`,
];
