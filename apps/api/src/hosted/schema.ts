/**
 * Phase 2/3 邀请制托管网关与扩展诊断身份的 MySQL 8 建表 DDL 定义。
 *
 * 包含账号与角色主表（`hosted_accounts`）、托管与诊断两套隔离的一次性登录/会话表、
 * 托管引导请求流水表、日维度 Token 预算表与上游模型尝试计费账本。
 */
function extensionSignins(table: 'hosted_signins' | 'trace_signins') {
  return `CREATE TABLE IF NOT EXISTS ${table} (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    challenge CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    oauth_state CHAR(64) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
    oauth_verifier CHAR(43) CHARACTER SET ascii COLLATE ascii_bin,
    status ENUM('pending', 'authorizing', 'callback', 'approved', 'denied', 'redeemed', 'cancelled') NOT NULL DEFAULT 'pending',
    github_id BIGINT UNSIGNED,
    expires_at BIGINT UNSIGNED NOT NULL,
    INDEX expiring_signins (expires_at)
  ) ENGINE=InnoDB`;
}

function extensionSessions(table: 'hosted_sessions' | 'trace_sessions') {
  return `CREATE TABLE IF NOT EXISTS ${table} (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    github_id BIGINT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    INDEX expiring_sessions (expires_at),
    FOREIGN KEY (github_id) REFERENCES hosted_accounts(github_id)
  ) ENGINE=InnoDB`;
}

export const traceIdentitySchema = [extensionSignins('trace_signins'), extensionSessions('trace_sessions')];

export const hostedSchema = [
  `CREATE TABLE IF NOT EXISTS hosted_accounts (
    github_id BIGINT UNSIGNED PRIMARY KEY,
    role ENUM('user', 'maintainer', 'admin') NOT NULL DEFAULT 'user',
    created_at BIGINT UNSIGNED NOT NULL
  ) ENGINE=InnoDB`,
  extensionSignins('hosted_signins'),
  extensionSessions('hosted_sessions'),
  `CREATE TABLE IF NOT EXISTS hosted_requests (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    github_id BIGINT UNSIGNED NOT NULL,
    node_count SMALLINT UNSIGNED NOT NULL,
    read_count TINYINT UNSIGNED NOT NULL,
    redactions SMALLINT UNSIGNED NOT NULL,
    result VARCHAR(32),
    elapsed_ms INT UNSIGNED,
    created_at BIGINT UNSIGNED NOT NULL,
    INDEX trace_age (created_at),
    FOREIGN KEY (github_id) REFERENCES hosted_accounts(github_id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS hosted_token_budget (
    utc_day INT UNSIGNED NOT NULL,
    scope VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    allocated BIGINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (utc_day, scope)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS hosted_attempts (
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    attempt TINYINT UNSIGNED NOT NULL,
    github_id BIGINT UNSIGNED NOT NULL,
    utc_day INT UNSIGNED NOT NULL,
    route VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    model VARCHAR(120) NOT NULL,
    price_version VARCHAR(32) NOT NULL,
    status ENUM('reserved', 'measured', 'estimated') NOT NULL,
    reserved_tokens INT UNSIGNED NOT NULL,
    input_tokens INT UNSIGNED NOT NULL,
    output_tokens INT UNSIGNED NOT NULL,
    cost_microusd BIGINT UNSIGNED NOT NULL,
    result VARCHAR(32),
    headers_ms INT UNSIGNED,
    elapsed_ms INT UNSIGNED,
    PRIMARY KEY (request_id, attempt),
    INDEX bill_day (utc_day, github_id),
    FOREIGN KEY (github_id) REFERENCES hosted_accounts(github_id)
  ) ENGINE=InnoDB`,
];
