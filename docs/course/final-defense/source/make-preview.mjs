/**
 * 将 Microsoft PowerPoint 实际导出的 10 张 1920×1080 单页图拼装为 2×5 缩略总览图（全页预览.png）。
 * 输入：tmp/final-defense-slides/slide-01.png .. slide-10.png
 * 输出：docs/course/final-defense/全页预览.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(__dirname, '../../../../');
const TMP_SLIDES_DIR = path.join(REPO_ROOT, 'tmp', 'final-defense-slides');

const requireRepo = createRequire(path.join(REPO_ROOT, 'package.json'));
const { chromium } = requireRepo('playwright');

async function run() {
  const thumbs = [];
  for (let i = 1; i <= 10; i++) {
    const p = path.join(TMP_SLIDES_DIR, `slide-${String(i).padStart(2, '0')}.png`);
    if (!fs.existsSync(p)) throw new Error(`Missing rendered slide PNG: ${p}`);
    const uri = `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
    thumbs.push(`<div class="cell"><div class="lbl">P${String(i).padStart(2, '0')}</div><img src="${uri}"/></div>`);
  }

  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 2200, height: 1120 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { background: #152139; padding: 36px; font-family: "Microsoft YaHei", sans-serif; }
      .title { color: #FFFFFF; font-size: 28px; font-weight: 800; margin-bottom: 24px; display:flex; justify-content:space-between; align-items:center; }
      .title span { color: #A9C4FF; font-size: 18px; font-weight: 600; }
      .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 20px; }
      .cell { border-radius: 10px; overflow: hidden; border: 2px solid #32476E; background: #1E2E4D; display: flex; flex-direction: column; }
      .cell img { display: block; width: 100%; aspect-ratio: 16/9; }
      .lbl { padding: 6px 12px; background: #1E2E4D; color: #A9C4FF; font-size: 13px; font-weight: 800; display: flex; justify-content: space-between; align-items: center; }
    </style></head><body>
      <div class="title">WebGuide AI 期末答辩原生 PPTX · PowerPoint 实渲全页预览（10 页 · 16:9）<span>统一产品蓝白视觉系统 · v0.1.0</span></div>
      <div class="grid">${thumbs.join('')}</div>
    </body></html>`,
    { waitUntil: 'load' },
  );
  const previewPath = path.join(OUT_DIR, '全页预览.png');
  await page.screenshot({ path: previewPath, type: 'png', fullPage: true });
  await browser.close();
  console.log(`Generated PowerPoint-rendered contact sheet -> ${previewPath}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
