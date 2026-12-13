import { createGovernedCatalog } from './catalog.js';
import { migrateGovernanceDatabase, openGovernanceDatabase } from './database.js';
import { importSqliteCatalog } from './import-sqlite.js';

const [command, file, ...rest] = process.argv.slice(2);
const address = process.env.WG_GOVERNANCE_DB_URL?.trim();
if (!address || rest.length || !(command === 'schema' && file === undefined || command === 'import-sqlite' && file)) {
  console.error('配置 WG_GOVERNANCE_DB_URL，然后执行 schema 或 import-sqlite <经验库快照>。');
  process.exitCode = 1;
} else {
  const database = openGovernanceDatabase(address);
  try {
    await migrateGovernanceDatabase(database);
    if (command === 'import-sqlite') console.log(await importSqliteCatalog(file!, createGovernedCatalog(database)));
    else console.log('经验治理表已准备。');
  } finally { await database.end(); }
}
