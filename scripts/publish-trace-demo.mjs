import { readFile, writeFile } from 'node:fs/promises';
import { isPublicTrace, isTraceBatch } from '@webguide/shared/navigation-trace';

const [input, output] = process.argv.slice(2);
if (!input?.endsWith('.json') || !output?.endsWith('.json')) {
  throw new Error('用法：node scripts/publish-trace-demo.mjs <浏览器夹具批次文件> <公开快照>');
}
const capture = JSON.parse(await readFile(input, 'utf8'));
if (!capture || capture.source !== 'browser-fixture' || !Array.isArray(capture.batches)
  || !capture.batches.length || capture.batches.length > 32 || !capture.batches.every(isTraceBatch)) {
  throw new Error('请选择 Chromium 联测输出的有效批次。');
}
const first = capture.batches[0];
if (!capture.batches.every(batch => batch.runId === first.runId && batch.mode === first.mode)) {
  throw new Error('样例必须来自同一轮引导。');
}
const events = new Map(capture.batches.flatMap(batch => batch.events.map(event => [event.sequence, event])));
const spans = [...events.values()].sort((left, right) => left.sequence - right.sequence)
  .map(({ stage, outcome, atMs, durationMs, count, headersMs }) => ({ stage, outcome, atMs, durationMs, count, headersMs }));
const snapshot = { version: 1, source: 'browser-fixture', date: capture.date, mode: first.mode, spans };
if (!isPublicTrace(snapshot)) throw new Error('快照字段校验失败。');
await writeFile(output, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
