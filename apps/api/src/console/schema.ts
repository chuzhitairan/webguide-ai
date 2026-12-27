/**
 * Phase 3 Web 治理控制台的 MySQL 8 建表 DDL 定义。
 *
 * 包含控制台一次性 OAuth 登录表（`console_signins`）、Web 会话表（`console_sessions`）
 * 及账号角色变更审计流水表（`console_role_audit`）。
 */
export const consoleSchema = [
  `CREATE TABLE IF NOT EXISTS console_signins (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    verifier CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    INDEX console_signins_expire (expires_at)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS console_sessions (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    github_id BIGINT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    INDEX console_sessions_expire (expires_at),
    FOREIGN KEY (github_id) REFERENCES hosted_accounts(github_id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS console_role_audit (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    github_id BIGINT UNSIGNED NOT NULL,
    previous_role ENUM('user','maintainer','admin') NULL,
    next_role ENUM('user','maintainer','admin') NOT NULL,
    actor VARCHAR(80) NOT NULL,
    reason VARCHAR(200) NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL
  ) ENGINE=InnoDB`,
];
