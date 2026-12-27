/**
 * 端云导航诊断追踪（Agent Trace）的 MySQL 8 建表 DDL 定义。
 *
 * 包含按用户归属与 30 天保留期索引的任务头表（`navigation_traces`）
 * 及级联删除的阶段跨度明细表（`navigation_trace_spans`）。
 */
export const navigationTraceSchema = [
  `CREATE TABLE IF NOT EXISTS navigation_traces (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    github_id BIGINT UNSIGNED NOT NULL,
    mode ENUM('direct','hosted') NOT NULL,
    result VARCHAR(16) CHARACTER SET ascii,
    result_sequence SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    created_at BIGINT UNSIGNED NOT NULL,
    INDEX owner_recent (github_id, created_at, id),
    INDEX retention (created_at),
    FOREIGN KEY (github_id) REFERENCES hosted_accounts(github_id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS navigation_trace_spans (
    run_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    sequence SMALLINT UNSIGNED NOT NULL,
    stage VARCHAR(16) CHARACTER SET ascii NOT NULL,
    outcome VARCHAR(16) CHARACTER SET ascii NOT NULL,
    offset_ms INT UNSIGNED NOT NULL,
    duration_ms INT UNSIGNED NOT NULL,
    sample_count SMALLINT UNSIGNED NULL,
    headers_ms INT UNSIGNED NULL,
    model_request CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
    PRIMARY KEY (run_id, sequence),
    FOREIGN KEY (run_id) REFERENCES navigation_traces(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
];
