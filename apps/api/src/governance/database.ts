/**
 * MySQL 8 连接池封装、全量表结构迁移入口与事务执行模板。
 *
 * 为同机小内存环境配置连接池与排队上限，并通过 `inTransaction` 统一处理提交、回滚与连接归还。
 */
import { createPool } from 'mysql2/promise';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { governanceSchema } from './schema.js';
import { hostedSchema, traceIdentitySchema } from '../hosted/schema.js';
import { consoleSchema } from '../console/schema.js';
import { navigationTraceSchema } from '../trace/schema.js';
import { evalSchema } from '../eval/schema.js';

export function openGovernanceDatabase(address: string, connectionLimit = 8) {
  return createPool({ uri: address, charset: 'utf8mb4', jsonStrings: true,
    connectionLimit, queueLimit: 64, connectTimeout: 4_000, enableKeepAlive: true });
}

export async function migrateGovernanceDatabase(database: Pool) {
  for (const definition of [...governanceSchema, ...hostedSchema, ...consoleSchema, ...traceIdentitySchema, ...navigationTraceSchema, ...evalSchema]) {
    await database.query(definition);
  }
}

export async function inTransaction<T>(database: Pool, work: (transaction: PoolConnection) => Promise<T>) {
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

export async function rows<T>(database: Pool | PoolConnection, statement: string, args: (string | number | null)[]) {
  const [result] = await database.execute<(RowDataPacket & T)[]>(statement, args);
  return result as T[];
}
