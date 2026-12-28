import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 默认检查刚构建的扩展，也可给一个解压后的目录来验下载包。
const target = process.argv[2];
const checkingZip = target === '--zip';
const output = fileURLToPath(new URL('../apps/extension/.output/', import.meta.url));
const production = target && !checkingZip ? resolve(target) : join(output, 'chrome-mv3');
const manifest = JSON.parse(await readFile(join(production, 'manifest.json'), 'utf8'));
const { version } = JSON.parse(await readFile(new URL('../apps/extension/package.json', import.meta.url), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, version, '扩展清单和 package.json 的版本应一致');
assert.equal(manifest.default_locale, 'zh_CN', '扩展应声明默认语言以支持中英双语商店页');
assert.equal(manifest.name, '__MSG_extName__');
assert.equal(manifest.description, '__MSG_extDescription__');
assert.equal(manifest.homepage_url, 'https://chuzhitairan.github.io/webguide-ai/');
assert.equal(manifest.minimum_chrome_version, '126', '代码使用 URL.parse()，需声明最低 Chromium 126');
for (const locale of ['zh_CN', 'en']) {
  const messages = JSON.parse(await readFile(join(production, '_locales', locale, 'messages.json'), 'utf8'));
  assert.ok(typeof messages.extName?.message === 'string' && messages.extName.message.trim().length > 0, `${locale} 缺少 extName`);
  assert.ok(typeof messages.actionTitle?.message === 'string' && messages.actionTitle.message.trim().length > 0, `${locale} 缺少 actionTitle`);
  const desc = messages.extDescription?.message;
  assert.ok(typeof desc === 'string' && desc.trim().length > 0 && desc.length <= 132,
    `${locale} extDescription 非空且不得超过 132 字符`);
}
assert.ok(manifest.side_panel?.default_path && manifest.background?.service_worker);
assert.deepEqual(manifest.host_permissions, ['*://*/*']);
assert.equal(manifest.optional_host_permissions?.length ?? 0, 0);
assert.equal(manifest.content_scripts?.length ?? 0, 0);
assert.deepEqual(new Set(manifest.permissions), new Set(['sidePanel', 'activeTab', 'scripting', 'storage', 'webNavigation']));
const scripts = (await readdir(production)).filter(name => name.endsWith('.js')).sort();
assert.deepEqual(scripts, [manifest.background.service_worker, 'guide-page.js', 'dock-page.js'].sort());
assert.deepEqual(manifest.web_accessible_resources?.flatMap(entry => entry.resources), ['dock.html']);
const pages = ['dock.html', manifest.side_panel.default_path];
const requiredFiles = new Set([
  ...pages, ...scripts, 'assets/page-agent-style.css',
  ...Object.values(manifest.icons ?? {}), ...Object.values(manifest.action?.default_icon ?? {}),
]);
for (const page of pages) {
  // WXT 在入口 HTML 里用根路径引用产物。确认这些脚本、样式和图标也在包内。
  const html = await readFile(join(production, page), 'utf8');
  const assets = [...html.matchAll(/\b(?:src|href)="\/([^"/][^"]*)"/g)];
  assert.ok(assets.some(([, path]) => path.endsWith('.js')), `${page} 缺少入口脚本`);
  for (const [, path] of assets) requiredFiles.add(path);
}
for (const path of requiredFiles) {
  const file = await stat(join(production, path));
  assert.ok(file.isFile() && file.size > 0, `${path} 不是可用的文件`);
}

async function checkFolder(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await checkFolder(path);
    else if (/\.(?:js|html|json)$/.test(entry.name)) {
      const source = await readFile(path, 'utf8');
      assert.doesNotMatch(source, /\beval\s*\(|\bnew\s+Function\s*\(/, path);
    }
  }
}
await checkFolder(production);
console.log('生产包验证通过：网页卡片、原生侧栏、后台和高亮样式齐全。');

if (checkingZip) {
  const name = `webguide-ai-v${version}-chrome-edge.zip`;
  const archive = await stat(join(output, name));
  assert.ok(archive.isFile() && archive.size > 0, '安装包尚未生成');
  console.log(`Chrome 和 Edge 安装包：apps/extension/.output/${name}`);
}
