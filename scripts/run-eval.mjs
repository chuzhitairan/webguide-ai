import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { evalSummary, isEvalReport, isEvalTrial, pairedEval } from '@webguide/shared/harness-eval';

// benchmark-v1 的 6 条 @harness-eval 用例每轮稳定产出 10 条 eval-trial 记录：
// task-matrix.spec.ts 8 条（含 design-export 的 learn/off/reuse 及 2 条阻断反例）+ guide-targets 1 条 + guide-arrival 1 条。
const expectedTrialsPerRepeat = 10;

const { values } = parseArgs({ options: {
  suite: { type: 'string', default: 'benchmark' }, output: { type: 'string', default: 'tmp/eval/report.json' },
  repeat: { type: 'string', default: '1' },
} });
const repeat = Number(values.repeat);
if (values.suite !== 'benchmark' || !/^\d+$/.test(values.repeat) || repeat < 1 || repeat > 30 || !values.output.endsWith('.json')) {
  throw new Error('用法：npm run eval -- --suite benchmark --output tmp/eval/report.json [--repeat 1–30]');
}

await mkdir('tmp', { recursive: true });
const scratch = await mkdtemp(resolve('tmp/eval-run-'));
try {
  const jsonPath = resolve(scratch, 'playwright.json');
  const env = { ...process.env, WG_EVAL_CAPTURE: '1', PLAYWRIGHT_JSON_OUTPUT_FILE: jsonPath };
  const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test',
    'tests/e2e/task-matrix.spec.ts', 'tests/e2e/guide-targets.spec.ts', 'tests/e2e/guide-arrival.spec.ts',
    '--grep', '@harness-eval', '--reporter', 'line,json', '--output', resolve(scratch, 'artifacts'), '--repeat-each', String(repeat)],
  { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  const raw = JSON.parse(await readFile(jsonPath, 'utf8'));

  function attachments(suite) {
    const tests = (suite.specs ?? []).flatMap(spec => spec.tests);
    const current = tests.flatMap(test => test.results).flatMap(item => item.attachments ?? []);
    return [...current, ...(suite.suites ?? []).flatMap(attachments)];
  }

  const trials = raw.suites.flatMap(attachments).filter(item => item.name === 'eval-trial').map(item => {
    const trial = JSON.parse(Buffer.from(item.body, 'base64').toString('utf8'));
    if (!isEvalTrial(trial)) throw new Error('评测记录结构错误。');
    return trial;
  });
  trials.sort((a, b) => a.caseId.localeCompare(b.caseId) || a.trial - b.trial || a.strategy.localeCompare(b.strategy));
  const summary = evalSummary(trials);
  const { paired } = pairedEval(trials.filter(item => item.strategy === 'off'), trials.filter(item => item.strategy === 'reuse'));
  const expected = trials.every(trial => trial.expected === 'complete' ? trial.truth && trial.announced : !trial.truth && !trial.announced);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format();
  const playwright = JSON.parse(await readFile('node_modules/playwright-core/browsers.json', 'utf8'));
  const chrome = playwright.browsers.find(browser => browser.name === 'chromium');
  const report = {
    version: 1, suite: 'benchmark-v1', source: 'simulation', date,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    browser: `chromium-${chrome.browserVersion}`, model: 'fixed-response-fixture', environment: `${process.platform}-${process.arch}`,
    seed: 1, passed: result.status === 0 && expected && summary.falseCompletions === 0
      && trials.length === expectedTrialsPerRepeat * repeat && paired.length === repeat, trials,
  };
  if (!isEvalReport(report)) throw new Error('评测结果不完整，无法生成有效报告。');
  await mkdir(dirname(resolve(values.output)), { recursive: true });
  await writeFile(resolve(values.output), JSON.stringify(report, null, 2) + '\n');
  console.info(`评测 ${trials.length} 次，完成 ${summary.completed} 次，误收尾 ${summary.falseCompletions} 次，配对 ${paired.length} 组。`);
  if (!report.passed) process.exitCode = 1;
} finally {
  await rm(scratch, { recursive: true, force: true });
}
