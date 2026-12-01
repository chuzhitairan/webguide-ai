import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const production = 'apps/extension/.output/chrome-mv3';
const manifest = JSON.parse(await readFile(join(production, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.ok(manifest.side_panel?.default_path && manifest.background?.service_worker);
assert.deepEqual(manifest.host_permissions, ['*://*/*']);
assert.equal(manifest.optional_host_permissions?.length ?? 0, 0);
assert.equal(manifest.content_scripts?.length ?? 0, 0);
assert.deepEqual(new Set(manifest.permissions), new Set(['sidePanel', 'activeTab', 'scripting', 'storage', 'webNavigation']));
const scripts = (await readdir(production)).filter(name => name.endsWith('.js')).sort();
assert.deepEqual(scripts, [manifest.background.service_worker, 'guide-page.js', 'dock-page.js'].sort());
assert.deepEqual(manifest.web_accessible_resources?.flatMap(entry => entry.resources), ['dock.html']);
for (const path of ['guide-page.js', 'dock-page.js', 'dock.html', 'assets/page-agent-style.css', manifest.side_panel.default_path, manifest.background.service_worker]) {
  await readFile(join(production, path));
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
