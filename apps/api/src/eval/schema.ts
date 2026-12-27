/**
 * 自动化导航评测（Harness Eval）档案库的 MySQL 8 建表 DDL 定义。
 *
 * 包含评测批次元数据表（`harness_eval_runs`）及按 `(run_id, case_id, trial_num, strategy)` 去重的试次结果表。
 */
export const evalSchema = [
  `CREATE TABLE IF NOT EXISTS harness_eval_runs (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    suite VARCHAR(40) NOT NULL,
    source ENUM('replay', 'simulation', 'real-site') NOT NULL,
    report_date CHAR(10) NOT NULL,
    revision CHAR(40) NOT NULL,
    browser VARCHAR(60) NOT NULL,
    model VARCHAR(60) NOT NULL,
    environment VARCHAR(60) NOT NULL,
    seed INT UNSIGNED NOT NULL,
    passed BOOLEAN NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    INDEX eval_recent (created_at, id)
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS harness_eval_trials (
    run_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    case_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    trial_num SMALLINT UNSIGNED NOT NULL,
    strategy ENUM('off', 'learn', 'reuse') NOT NULL,
    expected ENUM('complete', 'blocked') NOT NULL,
    truth BOOLEAN NOT NULL,
    announced BOOLEAN NOT NULL,
    highlight_ms INT UNSIGNED,
    model_calls SMALLINT UNSIGNED NOT NULL,
    tokens INT UNSIGNED,
    PRIMARY KEY (run_id, case_id, trial_num, strategy),
    FOREIGN KEY (run_id) REFERENCES harness_eval_runs(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
];
