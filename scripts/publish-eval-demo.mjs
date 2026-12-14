import { readFile, writeFile } from 'node:fs/promises';
import { isPublicEval } from '@webguide/shared/harness-eval';

const [input, output] = process.argv.slice(2);
if (!input?.endsWith('.json') || !output?.endsWith('.json')) throw new Error('用法：node scripts/publish-eval-demo.mjs <完整报告> <公开快照>');
const snapshot = { version: 1, report: JSON.parse(await readFile(input, 'utf8')) };
if (!isPublicEval(snapshot)) throw new Error('报告未通过验收，或包含公开契约之外的字段。');
await writeFile(output, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
