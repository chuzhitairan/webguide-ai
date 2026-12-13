import type { DatabaseSync } from 'node:sqlite';

export function writeExperienceTransaction<T>(db: DatabaseSync, write: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function ensureExperiencePauseColumn(db: DatabaseSync, table: 'experience_entries' | 'trial_arrival_hints') {
  const columns = db.prepare(`PRAGMA table_info(${table})`);
  // 服务和维护命令都可能先打开旧库。获取写锁后再检查一次，避免重复升级。
  if (columns.all().some(column => column.name === 'paused_reason')) return;
  writeExperienceTransaction(db, () => {
    if (!columns.all().some(column => column.name === 'paused_reason')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN paused_reason TEXT`);
    }
  });
}
