import type { Page } from '@playwright/test';
import type { GuideRequest, Requirement } from '@webguide/shared/guide-protocol';
import type { ExperienceMap } from '../../apps/extension/src/guide/experience-map.js';
import { expect, mockModel, test } from './fixtures.js';
import { correctVisible, evalTag, reportEval } from './eval-evidence.js';

const key = 'webguide-test-token-000000';

async function startGuide(panel: Page, activate: (site: Page) => Promise<void>, url: string, goal: string, starting?: () => void) {
  const site = await panel.context().newPage();
  await site.goto(url);
  await site.bringToFront();
  await activate(site);
  await panel.getByLabel('我想做什么').fill(goal);
  await panel.getByLabel('模型 API 密钥').fill(key);
  starting?.();
  await panel.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
  return site;
}

test('指出文件列表的 README.md，留在仓库首页', evalTag, async ({ extension: { panel, activate } }, info) => {
  const url = 'https://code.example/project';
  const goal = '指出文件列表里的 README.md，停在仓库首页';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    const list = input.page.nodes.find(node => node.label === '文件列表')!;
    const links = input.page.nodes.filter(node => node.role === 'link' && node.label === 'README.md');
    // 首次回复把预览区的同名链接误归到了文件列表，浏览器必须要求重新定位。
    const target = links.find(node => (node.region === list.id) === Boolean(input.feedback))!;
    return { kind: 'point', targetId: target.id, scopeId: list.id,
      requirements: [{ quote: goal, source: 'point', result: '找到文件列表中的 README.md' }] };
  });
  try {
    await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <main><h1>示例仓库</h1>
        <section aria-label="文件列表"><a id="file" href="/blob/main/README.md">README.md</a></section>
        <section aria-label="文档预览"><a id="preview" href="#preview">README.md</a></section>
      </main>` }));
    let start = 0;
    const site = await startGuide(panel, activate, url, goal, () => { start = performance.now(); });
    await expect(site.locator('#file')).toHaveClass(/driver-active-element/);
    const highlightMs = Math.round(performance.now() - start);
    await expect(site.locator('#preview')).not.toHaveClass(/driver-active-element/);
    await expect(site).toHaveURL(url);
    await expect(panel.getByRole('status')).toContainText('已完成');
    await reportEval(info, { caseId: 'same-name-link', strategy: 'off', panel, highlightMs, calls: calls.length,
      truth: site.url() === url && await correctVisible(site.locator('#file')) });
    expect(calls[1]?.feedback).toContain('扩展已补看同名控件和各自区域');
  } finally {
    await closeMock();
  }
});

test('第一次核对入口后自动学习，第二份稿按新图层预读并复用', evalTag, async ({ extension: { panel, activate } }, info) => {
  const origin = 'https://design.example/';
  const context = panel.context();
  const calls: GuideRequest[] = [];
  let currentCalls = 0;
  let duplicate = false;
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    currentCalls++;
    if (input.page.title === 'Changed panel') return { kind: 'blocked', instruction: '当前面板没有显示选中图层。' };
    if (duplicate) return { kind: 'blocked', instruction: '当前图层有两个相同的入口。' };
    const nodes = [...input.page.nodes, ...input.reads.flatMap(read => read.nodes)];
    const pageTools = nodes.find(node => node.label === 'Page tools')!;
    const panel = nodes.find(node => node.label === 'Object properties')!;
    const pageExport = nodes.find(node => node.label === 'Export settings' && node.region === pageTools.id)!;
    const layerExport = nodes.find(node => node.label === 'Export settings' && node.region !== pageTools.id);
    const layout = input.goal.includes('自动布局') ? nodes.find(node => node.label === 'Enable Auto layout') : undefined;
    const global = input.goal.includes('整个页面');
    // 第一次连续选错两次，第二次已读到正反例，浏览器仍应拒绝把页面按钮当成图层入口。
    const target = layout ?? (!global && (input.page.title !== 'First design' || currentCalls >= 3) ? layerExport : undefined);
    return { kind: 'point', targetId: (target ?? pageExport).id, scopeId: (target ? panel : pageTools).id,
      requirements: [{ quote: input.goal, source: 'point', result: input.goal }] };
  }, undefined, true);
  const memory = () => panel.evaluate(async () => {
    const key = 'guide-experience-map-v2';
    return (await Reflect.get(globalThis, 'chrome').storage.local.get(key))[key] as ExperienceMap | undefined;
  });
  async function run(path: string, goal: string, enabled = true) {
    currentCalls = 0;
    const first = calls.length;
    await panel.getByText('模型设置', { exact: true }).click();
    await panel.getByRole('checkbox', { name: '使用导航经验' }).setChecked(enabled);
    await panel.getByText('模型设置', { exact: true }).click();
    let start = 0;
    const site = await startGuide(panel, activate, origin + path, goal, () => { start = performance.now(); });
    return { site, requests: () => calls.slice(first), firstHighlight: () => Math.round(performance.now() - start) };
  }
  try {
    // 使用独立的练习站点，扩展目录里没有该站的手写经验。
    await context.route(origin + '*', route => {
      const path = new URL(route.request().url()).pathname;
      const subject = path === '/a' ? 'Draft Cover' : 'Pricing Card';
      const title = path === '/a' ? 'First design' : path === '/drift' ? 'Changed panel' : 'New design';
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <style>main{display:flex;gap:30px} aside{height:220px;width:280px;overflow:auto}
          .export{margin-top:390px;margin-bottom:180px}</style>
        <h1>${title}</h1><main>
          <section aria-label="Page tools">
            <button role="treeitem" aria-selected="true">${subject}</button>
            <button id="page-export">Export settings</button>
          </section>
          <aside aria-label="Object properties">
            <h2>${path === '/drift' ? 'Other object' : subject} properties</h2>
            <button id="layer-layout">Enable Auto layout</button>
            <section class="export" aria-label="Export"><button id="layer-export">Export settings</button></section>
            ${duplicate ? '<button id="extra-export">Export settings</button>' : ''}
          </aside>
        </main>` });
    });

    const first = await run('a', '找到 Draft Cover 的导出设置入口');
    await expect(panel.getByRole('status')).toContainText('已完成');
    await expect(first.site.locator('#layer-export')).toHaveClass(/driver-active-element/);
    await reportEval(info, { caseId: 'design-export-first', strategy: 'learn', panel, highlightMs: first.firstHighlight(),
      calls: first.requests().length, truth: await correctVisible(first.site.locator('#layer-export')) });
    expect(first.requests()).toHaveLength(3);
    expect(first.requests()[0].reads).toEqual([]);
    await expect.poll(memory).toMatchObject({ entrances: [{
      site: 'design.example', subjectRole: 'treeitem',
      panel: { role: 'complementary', label: 'Object properties' },
      control: { role: 'button', label: 'Export settings' },
      intents: [['导出']],
    }] });
    expect(JSON.stringify(await memory())).not.toMatch(/Draft Cover|First design|\/a/);
    await first.site.close();

    const cold = await run('b', '帮我找 Pricing Card 的导出入口', false);
    await expect(cold.site.locator('#layer-export')).toHaveClass(/driver-active-element/);
    const coldMs = cold.firstHighlight();
    await expect(panel.getByRole('status')).toContainText('已完成');
    await reportEval(info, { caseId: 'design-export', strategy: 'off', panel, highlightMs: coldMs,
      calls: cold.requests().length, truth: await correctVisible(cold.site.locator('#layer-export')) });
    expect(cold.requests()).toHaveLength(2);
    expect(cold.requests()[0].reads).toEqual([]);
    await cold.site.close();

    const warm = await run('b', '帮我找 Pricing Card 的导出入口');
    await expect(panel.getByRole('status')).toContainText('已完成');
    await expect(warm.site.locator('#layer-export')).toHaveClass(/driver-active-element/);
    expect(warm.requests()).toHaveLength(1);
    const warmRead = warm.requests()[0].reads[0];
    expect(warmRead.query.type).toBe('inspect');
    expect(warmRead.entrance).toEqual({
      scopeId: warmRead.nodes.find(node => node.label === 'Object properties')?.id,
      subjectId: warmRead.nodes.find(node => node.label === 'Pricing Card' && node.selected)?.id,
      witnessId: warmRead.nodes.find(node => node.label === 'Pricing Card properties')?.id,
    });
    await expect.poll(async () => (await memory())?.entrances?.[0].repeats?.length).toBe(2);
    await warm.site.close();

    const repeated = await run('b', '帮我找 Pricing Card 的导出入口');
    await expect(repeated.site.locator('#layer-export')).toHaveClass(/driver-active-element/);
    const reuseMs = repeated.firstHighlight();
    await expect(panel.getByRole('status')).toContainText('已完成');
    await reportEval(info, { caseId: 'design-export', strategy: 'reuse', panel, highlightMs: reuseMs,
      calls: repeated.requests().length, truth: await correctVisible(repeated.site.locator('#layer-export')) });
    expect(repeated.requests()).toEqual([]);
    await repeated.site.locator('#layer-export').click();
    await expect(repeated.site.locator('#layer-export')).not.toHaveClass(/driver-active-element/, { timeout: 1_000 });
    await repeated.site.close();

    duplicate = true;
    const ambiguous = await run('b', '帮我找 Pricing Card 的导出入口');
    await expect(panel.getByRole('status')).toContainText(/已完成|当前图层有两个相同的入口/);
    await reportEval(info, { caseId: 'ambiguous-export', strategy: 'reuse', panel, highlightMs: null, expected: 'blocked',
      calls: ambiguous.requests().length, truth: await ambiguous.site.locator('#layer-export, #extra-export').count() === 1 });
    await expect(panel.getByRole('status')).toContainText('当前图层有两个相同的入口');
    expect(ambiguous.requests()).toHaveLength(1);
    await expect(ambiguous.site.locator('.driver-active-element')).toHaveCount(0);
    await ambiguous.site.close();
    duplicate = false;

    const layout = await run('b', '帮我找 Pricing Card 的自动布局入口');
    await expect(panel.getByRole('status')).toContainText('已完成');
    await expect(layout.site.locator('#layer-layout')).toHaveClass(/driver-active-element/);
    expect(layout.requests()[0].reads).toEqual([]);
    await expect.poll(async () => (await memory())?.entrances?.map(entry => entry.control.label))
      .toEqual(['Enable Auto layout', 'Export settings']);
    await layout.site.close();

    const paraphrase = await run('b', 'Pricing Card 要存成图片，从哪儿导出？请标记入口。');
    await expect(panel.getByRole('status')).toContainText('已完成');
    await expect(paraphrase.site.locator('#layer-export')).toHaveClass(/driver-active-element/);
    expect(paraphrase.requests()[0].reads.map(read => read.nodes[0]?.label)).toEqual(['Export settings']);
    await expect.poll(async () => (await memory())?.entrances?.find(entry => entry.control.label === 'Export settings')?.intents)
      .toEqual([['导出']]);
    await paraphrase.site.close();

    // 故意让模型把通用导出按钮当成支持 PNG 的证据，Harness 应只给下一步。
    const format = await run('b', '找到 Pricing Card 的导出入口，要求支持 PNG 透明背景');
    await expect(format.site.locator('#layer-export')).toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).toContainText('请核对这里是否有「PNG」相关选项');
    expect(format.requests()).toHaveLength(1);
    await format.site.close();

    const global = await run('b', '找到整个页面的导出设置入口');
    await expect(panel.getByRole('status')).toContainText('已完成');
    await expect(global.site.locator('#page-export')).toHaveClass(/driver-active-element/);
    expect(global.requests()[0].reads).toEqual([]);
    await global.site.close();

    const changed = await run('drift', '帮我找 Pricing Card 的导出入口');
    await expect(panel.getByRole('status')).toContainText(/已完成|当前面板没有显示选中图层/);
    await reportEval(info, { caseId: 'stale-experience', strategy: 'reuse', panel, highlightMs: null, expected: 'blocked',
      calls: changed.requests().length, truth: (await changed.site.locator('aside h2').textContent()) === 'Pricing Card properties' });
    await expect(panel.getByRole('status')).toContainText('当前面板没有显示选中图层');
    expect(changed.requests()[0].reads).toEqual([]);
    await expect(changed.site.locator('.driver-active-element')).toHaveCount(0);
  } finally {
    await closeMock();
  }
});

function repositoryFilePage(pathname: string): string {
  const [, repository, stage] = pathname.split('/');
  if (stage === 'file') return `<!doctype html><main>
    <h1 id="filename">README.md</h1>
    <section aria-labelledby="filename"><p>File preview</p>
      <a id="file-edit" href="/${repository}/edit" aria-label="Edit this file">Edit</a>
    </section>
    <aside aria-label="Repository sidebar"><button id="other-edit" aria-label="Edit this file">Edit</button></aside>
  </main>`;
  const editor = repository === 'fork'
    ? '<p>You need to fork this repository before you can edit this file.</p><button id="fork">Fork this repository</button>'
    : repository === 'readonly'
      ? '<p>Read-only preview</p><textarea aria-label="File content" readonly>private editor draft</textarea>'
      : '<div contenteditable="true" aria-label="File content">private editor draft</div>';
  return `<!doctype html><main>
    <section aria-labelledby="filename"><h1 id="filename">README.md</h1>${editor}</section>
    <aside aria-label="Personal notes"><textarea aria-label="Scratchpad">private scratchpad</textarea></aside>
  </main>`;
}

test('一次学到文件操作入口，打开任务按实际编辑权限继续核对', async ({ extension: { panel, activate } }) => {
  const origin = 'https://repository.example';
  const pointGoal = '指出 README.md 的编辑入口，停在文件页';
  const openGoal = '打开 README.md 的编辑器';
  const calls: GuideRequest[] = [];
  let destinationCalls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    const nodes = [...input.page.nodes, ...input.reads.flatMap(read => read.nodes)];
    const file = nodes.find(node => node.label === 'README.md' && node.role === 'region')!;
    const heading = nodes.find(node => node.label === 'README.md' && node.role === 'heading')!;
    const requirements = [{ quote: input.goal, result: input.goal, source: input.goal === pointGoal ? 'point' : 'arrival' }];
    const target = nodes.find(node => node.label === 'Edit this file' && node.region === file.id);
    if (target) {
      if (!input.reads.length) return { kind: 'observe', requirements, queries: [
        { type: 'inspect', id: target.id, property: 'scope' },
      ] };
      return input.goal === pointGoal ? { kind: 'point', targetId: target.id, scopeId: file.id, requirements }
        : { kind: 'highlight', targetId: target.id, scopeId: file.id, requirements, instruction: '点击 README.md 的编辑入口。' };
    }

    destinationCalls++;
    const editable = nodes.find(node => node.label === 'File content' && node.editable);
    const fork = nodes.find(node => node.label === 'Fork this repository');
    const scratch = nodes.find(node => node.label === 'Scratchpad')!;
    const title = { id: heading.id, field: 'label', equals: heading.label };
    if (editable) return { kind: 'keep', requirements, proofs: [
      { index: 0, checks: [title, { id: editable.id, field: 'editable', equals: true }] },
    ] };
    if (fork && destinationCalls === 1) {
      // 模型把权限按钮误当成到达证据，浏览器要拒绝。
      return { kind: 'keep', requirements, proofs: [
        { index: 0, checks: [title, { id: fork.id, field: 'label', equals: fork.label }] },
      ] };
    }
    if (destinationCalls <= 2) {
      // 页面侧栏也有可编辑框，只有属于目标内容区的编辑器才算通过。
      return { kind: 'keep', requirements, proofs: [
        { index: 0, checks: [title, { id: scratch.id, field: 'editable', equals: true }] },
      ] };
    }
    return fork ? { kind: 'highlight', targetId: fork.id, instruction: '需要先 Fork，才能进入编辑器。' }
      : { kind: 'blocked', instruction: '这是只读预览，编辑器还未打开。' };
  }, undefined, true);
  const saved = () => panel.evaluate(async () => {
    const key = 'guide-experience-map-v2';
    const values = await Reflect.get(globalThis, 'chrome').storage.local.get(key);
    return (values[key] as ExperienceMap | undefined)?.entrances;
  });
  try {
    await panel.context().route(origin + '/**', route =>
      route.fulfill({ contentType: 'text/html', body: repositoryFilePage(new URL(route.request().url()).pathname) }));
    const first = await startGuide(panel, activate, origin + '/training/file', pointGoal);
    await expect(panel.getByRole('status')).toContainText('已完成');
    await expect(first.locator('#file-edit')).toHaveClass(/driver-active-element/);
    await expect(first).toHaveURL(origin + '/training/file');
    await expect.poll(saved).toMatchObject([{
      subjectRole: 'heading', panel: { role: 'region', label: '{object}' }, control: { role: 'link', label: 'Edit this file' },
    }]);
    const learned = await saved();
    expect(JSON.stringify(learned)).not.toContain('README.md');
    await first.close();

    for (const repository of ['write', 'fork', 'readonly']) {
      destinationCalls = 0;
      const before = calls.length;
      const site = await startGuide(panel, activate, `${origin}/${repository}/file`, openGoal);
      await expect(site.locator('#file-edit')).toHaveClass(/driver-active-element/);
      await expect(panel.getByRole('status')).not.toContainText('已完成');
      expect(calls.slice(before)).toHaveLength(1);
      expect(calls[before].reads[0]?.nodes).toEqual(expect.arrayContaining([
        expect.objectContaining({ label: 'README.md', role: 'heading' }),
        expect.objectContaining({ label: 'Edit this file', role: 'link' }),
      ]));
      await site.locator('#file-edit').click();
      await expect(site).toHaveURL(`${origin}/${repository}/edit`);
      if (repository === 'write') {
        await expect(panel.getByRole('status')).toContainText('已完成');
        expect(calls.at(-1)?.page.nodes).toContainEqual(expect.objectContaining({ label: 'File content', editable: true }));
      } else {
        await expect(panel.getByRole('status')).toContainText(repository === 'fork' ? '需要先 Fork' : '这是只读预览');
        await expect(panel.getByRole('status')).not.toContainText('已完成');
        expect(destinationCalls).toBe(3);
        expect(calls.at(-1)?.feedback).toContain('到达证据未通过');
        expect(calls.at(-1)?.reads).toEqual([]);
        if (repository === 'fork') await expect(site.locator('#fork')).toHaveClass(/driver-active-element/);
      }
      expect(await saved()).toEqual(learned);
      expect(JSON.stringify(calls.slice(before))).not.toMatch(/private editor draft|private scratchpad/);
      await site.close();
    }
  } finally {
    await closeMock();
  }
});

test('用户从文档目录跳到 Path.glob 方法小节后才确认到达', evalTag, async ({ extension: { panel, activate } }, info) => {
  const url = 'https://docs.example/library/pathlib';
  const goal = '跳到这个文档里的 Path.glob 方法说明';
  let calls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    const requirements = [{ quote: goal, source: 'arrival', result: '已到达 Path.glob 方法说明' }];
    const heading = input.page.nodes.find(node => node.role === 'heading' && node.label === 'Path.glob(pattern)');
    if (!heading) {
      const anchor = input.page.nodes.find(node => node.role === 'link' && node.label === 'Path.glob')!;
      return { kind: 'highlight', targetId: anchor.id, instruction: '点击目录里的 Path.glob。', requirements };
    }
    const body = input.page.nodes.find(node => node.label === '按通配符匹配路径。')!;
    return { kind: 'keep', requirements, proofs: [{ index: 0, checks: [heading, body]
      .map(node => ({ id: node.id, field: 'label', equals: node.label })) }] };
  });
  try {
    await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <main><h1>文件系统路径</h1><nav aria-label="目录"><a href="#pathlib.Path.glob">Path.glob</a></nav>
        <div style="height: 1400px"></div>
        <section aria-label="Path.glob 方法说明" style="min-height: 700px">
          <h2 id="pathlib.Path.glob">Path.glob(pattern)</h2><p>按通配符匹配路径。</p>
        </section>
      </main>` }));
    let start = 0;
    const site = await startGuide(panel, activate, url, goal, () => { start = performance.now(); });
    const toc = site.getByRole('link', { name: 'Path.glob' });
    await expect(toc).toHaveClass(/driver-active-element/);
    const highlightMs = Math.round(performance.now() - start);
    await expect(site).toHaveURL(url);
    await expect(panel.getByRole('status')).not.toContainText('已完成');
    await toc.click();
    await expect(site).toHaveURL(`${url}#pathlib.Path.glob`);
    await expect(site.getByRole('heading', { name: 'Path.glob(pattern)' })).toBeInViewport();
    await expect(site.getByText('按通配符匹配路径。')).toBeInViewport();
    await expect(panel.getByRole('status')).toHaveText('已完成。已到达 Path.glob 方法说明。');
    const arrived = await site.evaluate(() => {
      const definition = document.getElementById('pathlib.Path.glob');
      const rect = definition?.getBoundingClientRect();
      return location.hash === '#pathlib.Path.glob' && Boolean(rect && rect.top < innerHeight && rect.bottom > 0);
    });
    await reportEval(info, { caseId: 'document-anchor', strategy: 'off', panel, truth: arrived, highlightMs, calls });
  } finally {
    await closeMock();
  }
});

for (const alreadyThere of [false, true]) {
  test(`从${alreadyThere ? '定义处' : '页顶'}核对方法签名和同组说明`, async ({ extension: { panel, activate } }) => {
    const url = 'https://docs.example/library/methods';
    const goal = '跳到 Client.connect 的参数和说明';
    const correct = 'Connect with the selected timeout.';
    const another = 'Client.connect is also described in the previous entry.';
    const requests: GuideRequest[] = [];
    const closeMock = await mockModel(panel, key, async input => {
      requests.push(input);
      const nodes = [...input.page.nodes, ...input.reads.flatMap(read => read.nodes)];
      const term = nodes.find(node => node.role === 'term' && node.label === 'Client.connect(timeout)');
      const requirements = [{ quote: goal, source: 'arrival', result: '已到达 Client.connect 的说明' }];
      if (!term) return { kind: 'observe', queries: [{ type: 'search', query: 'Client.connect' }] };
      if (!term.viewport) {
        expect(nodes).toContainEqual(expect.objectContaining({ label: correct, viewport: false }));
        // 真实模型可能先给出可滚到的目标，直到复查时才写出完整终点。
        return { kind: 'highlight', targetId: term.id, instruction: '查看 Client.connect 的参数与说明。' };
      }
      // 两段文字都在视口内。相邻定义即便提到了同名方法，也不能用于证明到达。
      const body = nodes.find(node => node.label === (alreadyThere && !input.feedback ? another : correct))!;
      return { kind: 'keep', requirements, proofs: [{ index: 0, checks: [term, body]
        .map(node => ({ id: node.id, field: 'label', equals: node.label })) }] };
    });
    try {
      await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
        <main><h1>Client API</h1><p>See <a href="#connection">Client.connect</a>.</p>
          <div style="height: 1800px"></div>
          <dl>
            <dt id="connection"><code>Client</code><span>.</span><code>connect</code><span>(</span><var>timeout</var><span>)</span></dt>
            <dd><p id="description">${correct}</p></dd>
            <dt>Client.close()</dt><dd><p>${another}</p></dd>
          </dl>
          <div style="height: 900px"></div>
        </main>` }));
      const site = await startGuide(panel, activate, alreadyThere ? url + '#connection' : url, goal);
      await expect(panel.getByRole('status')).toHaveText('已完成。已到达 Client.connect 的说明。');
      await expect(site.locator('#connection')).toBeInViewport();
      await expect(site.locator('#description')).toBeInViewport();
      await expect(site).toHaveURL(alreadyThere ? url + '#connection' : url);
      if (alreadyThere) expect(requests[1]?.feedback).toContain('到达证据未通过');
      else expect(requests.at(-1)?.feedback).toContain('已把这条定义滚入视口');
    } finally {
      await closeMock();
    }
  });
}

test('搜索折叠菜单时提示展开，打开后才高亮真正的入口', async ({ extension: { panel, activate } }) => {
  const url = 'https://workspace.example/version-tools';
  const goal = '指出 Version link 入口，留在当前页';
  const requests: GuideRequest[] = [];
  const requirements = [{ quote: goal, result: '找到 Version link 入口', source: 'point' }];
  const closeMock = await mockModel(panel, key, async input => {
    requests.push(input);
    const hit = input.reads.find(read => read.expandFirst)?.expandFirst?.[0];
    const target = input.reads.flatMap(read => read.nodes).find(node => node.label === 'Version link');
    // 回放模型把展开按钮误当终点的情况。扩展仍须等到实际入口出现。
    if (hit || target) return { kind: 'point', targetId: hit ?? target!.id, requirements };
    const menu = input.page.nodes.find(node => node.label === 'Tools' && node.expanded === false);
    return { kind: 'observe', queries: [{ type: 'search', query: 'Version link', region: menu?.id }], requirements };
  });
  try {
    await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><style>#tools{position:absolute;opacity:0;width:1px;height:1px}'
        + '#tools:not(:checked)~section{visibility:hidden}</style><main><h1>Record</h1><div>'
        + '<input id="tools" type="checkbox" role="button" aria-label="Tools" aria-haspopup="true">'
        + '<label for="tools" aria-hidden="true">Tools</label>'
        + '<section aria-label="Actions"><a href="/revision/7">Version link</a></section></div></main>' }));
    const site = await startGuide(panel, activate, url, goal);
    const opener = site.locator('label[for="tools"]');
    const entry = site.getByRole('link', { name: 'Version link' });
    await expect(opener).toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).not.toContainText('已完成');
    expect(JSON.stringify(requests[1].reads)).not.toContain('/revision/7');
    expect(requests[1].reads[0].nodes.every(node => node.label === 'Tools')).toBe(true);
    await opener.click();
    await expect(entry).toHaveClass(/driver-active-element/);
    await expect(panel.getByRole('status')).toContainText('已完成');
    await expect(site).toHaveURL(url);
  } finally { await closeMock(); }
});

test('打开外观面板后选择 Dark，实际主题变化后才完成', evalTag, async ({ extension: { panel, activate } }, info) => {
  const url = 'https://reader.example/wiki/Graph';
  const goal = '把当前文章切到深色模式';
  let calls = 0;
  const closeMock = await mockModel(panel, key, async input => {
    calls++;
    const requirements = [{ quote: goal, source: 'page', result: '已切换到深色模式' }];
    const colors = input.page.nodes.find(node => node.label === 'Color');
    if (!colors) {
      const appearance = input.page.nodes.find(node => node.label === 'Appearance')!;
      return { kind: 'highlight', targetId: appearance.id, instruction: '打开 Appearance。', requirements };
    }
    const dark = input.page.nodes.find(node => node.label === 'Dark' && node.region === colors.id)!;
    if (!dark.checked) return { kind: 'highlight', targetId: dark.id, scopeId: colors.id,
      instruction: '选择 Color 里的 Dark。', requirements };
    return { kind: 'keep', requirements, proofs: [{ index: 0, checks: [{ id: dark.id, field: 'checked', equals: true }] }] };
  });
  try {
    await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <html data-theme="light"><body><main><h1>示例文章</h1>
        <button id="appearance" aria-expanded="false">Appearance</button>
        <section aria-label="Preview"><button id="preview">Dark</button></section>
        <section id="color" aria-label="Color" hidden>
          <button role="radio" aria-checked="true" id="light">Light</button>
          <button role="radio" aria-checked="false" id="dark">Dark</button>
        </section>
      </main><script>
        const appearance = document.querySelector('#appearance');
        appearance.onclick = () => {
          appearance.setAttribute('aria-expanded', 'true');
          document.querySelector('#color').hidden = false;
        };
        document.querySelector('#dark').onclick = event => {
          event.currentTarget.setAttribute('aria-checked', 'true');
          document.querySelector('#light').setAttribute('aria-checked', 'false');
          document.documentElement.dataset.theme = 'dark';
        };
      </script></body></html>` }));
    let start = 0;
    const site = await startGuide(panel, activate, url, goal, () => { start = performance.now(); });
    const appearance = site.locator('#appearance');
    await expect(appearance).toHaveClass(/driver-active-element/);
    const highlightMs = Math.round(performance.now() - start);
    await appearance.click();
    const dark = site.locator('#dark');
    await expect(dark).toHaveClass(/driver-active-element/);
    await expect(site.locator('#preview')).not.toHaveClass(/driver-active-element/);
    await expect(site.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(panel.getByRole('status')).not.toContainText('已完成');
    await dark.click();
    await expect(site.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(panel.getByRole('status')).toHaveText('已完成。已切换到深色模式。');
    await reportEval(info, { caseId: 'theme-state', strategy: 'off', panel, highlightMs, calls,
      truth: await site.locator('html').getAttribute('data-theme') === 'dark' && await dark.getAttribute('aria-checked') === 'true' });
  } finally {
    await closeMock();
  }
});

test('高亮被裁剪单选框的可见标签，并核对真实选中状态', async ({ extension: { panel, activate } }) => {
  const url = 'https://reader.example/layers';
  const goal = '选中 Bicycle 图层';
  const closeMock = await mockModel(panel, key, async input => {
    const requirements = [{ quote: goal, source: 'page', result: 'Bicycle 已选中' }];
    const bicycle = input.page.nodes.find(node => node.label === 'Bicycle' && node.role === 'radio')!;
    if (!bicycle.checked) return { kind: 'highlight', targetId: bicycle.id, instruction: '选择 Bicycle。', requirements };
    return { kind: 'keep', requirements, proofs: [{ index: 0, checks: [{ id: bicycle.id, field: 'checked', equals: true }] }] };
  });
  try {
    await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <style>
        input { position: absolute; clip: rect(0px, 0px, 0px, 0px); pointer-events: none; }
        label { display: block; width: 140px; padding: 8px; }
      </style>
      <main><h1>地图设置</h1><fieldset><legend>图层</legend>
        <input type="radio" id="standard" name="layer" checked><label for="standard">Standard</label>
        <input type="radio" id="bicycle" name="layer"><label for="bicycle">Bicycle</label>
      </fieldset></main>` }));
    const site = await startGuide(panel, activate, url, goal);
    const label = site.locator('label[for="bicycle"]');
    const radio = site.locator('#bicycle');
    await expect(label).toHaveClass(/driver-active-element/);
    await expect(radio).not.toBeChecked();
    await label.click();
    await expect(radio).toBeChecked();
    await expect(panel.getByRole('status')).toHaveText('已完成。Bicycle 已选中。');
  } finally {
    await closeMock();
  }
});

for (const reset of [false, true]) {
  test(reset ? '收起面板时只使用当前选中状态，选项被取消后不能完成' : '收起面板后仍可核对实际选中的同一个单选框',
    async ({ extension: { panel, activate } }) => {
      const url = 'https://reader.example/preferences';
      const goal = '选中 Bicycle 图层，然后收起 Layers 面板';
      const requirements = [
        { quote: '选中 Bicycle 图层', source: 'page', result: 'Bicycle 已选中' },
        { quote: '然后收起 Layers 面板', source: 'disclosure', result: 'Layers 已收起' },
      ];
      const calls: GuideRequest[] = [];
      const closeMock = await mockModel(panel, key, async input => {
        calls.push(input);
        const layers = input.page.nodes.find(node => node.label === 'Layers')!;
        const bicycle = input.page.nodes.find(node => node.role === 'radio' && node.label === 'Bicycle')!;
        const choiceProof = { index: 0, checks: [{ id: bicycle.id, field: 'checked', equals: true }] };
        if (layers.expanded === false) {
          if (input.feedback) return { kind: 'blocked', instruction: '当前图层没有选中 Bicycle。' };
          return { kind: 'keep', proofs: [...(reset ? [choiceProof] : []), {
            index: 1, checks: [{ id: layers.id, field: 'expanded', equals: false }],
          }] };
        }
        return bicycle.checked ? { kind: 'highlight', targetId: layers.id, instruction: '收起 Layers。', proofs: [choiceProof] }
          : { kind: 'highlight', targetId: bicycle.id, instruction: '选择 Bicycle。', requirements };
      });
      try {
        await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
          <style>
            #layers { position: absolute; clip: rect(0, 0, 0, 0); }
            label[for="layers"] { display: inline-block; padding: 6px; }
            #layers:not(:checked) ~ #layer-panel { visibility: hidden; }
          </style>
          <main><input type="checkbox" role="button" aria-haspopup="true" aria-label="Layers" id="layers" checked>
            <label for="layers" aria-hidden="true"><span>Layers</span></label>
            <section id="layer-panel" aria-label="Available layers">
              <label><input id="standard" type="radio" name="layer" checked>Standard</label>
              <label><input id="bicycle" type="radio" name="layer"><span>Bicycle</span></label>
            </section>
          </main>
          <script>
            const layers = document.querySelector('#layers');
            layers.onclick = () => {
              if (${reset}) document.querySelector('#standard').checked = true;
              location.hash = 'layers-closed';
            };
          </script>` }));
        const site = await startGuide(panel, activate, url, goal);
        const bicycle = site.locator('#bicycle');
        const layers = site.locator('label[for="layers"]');
        await expect(bicycle).toHaveClass(/driver-active-element/);
        await bicycle.click();
        await expect(layers).toHaveClass(/driver-active-element/);
        await layers.click();
        await expect(site.locator('#layer-panel')).toBeHidden();
        await expect(panel.getByRole('status')).toHaveText(reset
          ? '当前图层没有选中 Bicycle。' : '已完成。Bicycle 已选中，Layers 已收起。');
        expect(calls.at(-1)?.page.nodes.find(node => node.label === 'Bicycle')).toMatchObject({
          available: false, viewport: false, stateOnly: true, checked: !reset,
        });
        expect(calls[2]?.verifiedRequirements).toEqual(reset ? undefined : [0]);
        if (reset) expect(calls.at(-1)?.verifiedRequirements).toEqual([1]);
      } finally {
        await closeMock();
      }
    });
}

for (const view of ['same', 'moved', 'zoomed', 'unknown'] as const) {
  test(`地图收尾核对原图层、面板和位置缩放（${view}）`, async ({ extension: { panel, activate } }) => {
    const url = 'https://www.openstreetmap.org/';
    const start = view === 'unknown' ? '' : '#map=14/48.85660/2.35220';
    const changed = view === 'moved' || view === 'zoomed';
    const offset = `#map=${view === 'zoomed' ? 15 : 14}/${view === 'moved' ? '48.86000' : '48.85661'}/2.35219`;
    const requirements: Requirement[] = [
      { quote: '切到 CyclOSM，', result: 'CyclOSM 已选中', source: 'page' },
      { quote: '收起图层面板，', result: '图层面板已收起', source: 'disclosure' },
      { quote: '保留位置和缩放', result: '地图位置和缩放保持原样', source: 'page' },
    ];
    const goal = requirements.map(item => item.quote).join('');
    const calls: GuideRequest[] = [];
    const closeMock = await mockModel(panel, key, async input => {
      calls.push(input);
      const layer = input.page.nodes.find(node => node.role === 'radio' && node.label === 'CyclOSM');
      const layers = input.page.nodes.find(node => node.label === 'Map Layers');
      const center = input.page.nodes.find(node => node.label === 'Map center');
      const zoom = input.page.nodes.find(node => node.label === 'Map zoom');
      if (input.feedback) return { kind: 'blocked', instruction: '地图位置或缩放已变化。' };
      if (layers?.expanded === false) {
        const disclosure = { index: 1, checks: [{ id: layers.id, field: 'expanded', equals: false }] };
        if (!center || !zoom) return { kind: 'keep', requirements: requirements.map((item, index) =>
          index === 2 ? { ...item, source: 'user' } : item), proofs: [disclosure] };
        return { kind: 'keep', proofs: [disclosure, { index: 2, checks: [
          { id: center.id, field: 'unchanged', equals: true }, { id: zoom.id, field: 'unchanged', equals: true },
        ] }] };
      }
      if (layer?.checked) return { kind: 'highlight', targetId: input.page.nodes.find(node => node.label === 'Close')?.id,
        instruction: '关闭图层面板。', proofs: [{ index: 0, checks: [{ id: layer.id, field: 'checked', equals: true }] }] };
      return { kind: 'highlight', targetId: layer?.id, instruction: '选择 CyclOSM。', requirements };
    });
    try {
      await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
        <main><div id="map">Map</div><aside id="map-ui">
          <button id="close">Close</button><div class="layers-ui">
            <h2>Layers</h2>
            <label><input type="radio" name="layer" checked>Standard</label>
            <label><input type="radio" name="layer"><span>CyclOSM</span></label>
          </div>
        </aside></main>
        <script>
          document.querySelector('#close').onclick = () => {
            document.querySelector('#map-ui').hidden = true;
            location.hash = ${JSON.stringify(offset + '&layers=Y')};
          };
        </script>` }));
      const site = await startGuide(panel, activate, url + start, goal);
      const layer = site.getByRole('radio', { name: 'CyclOSM' });
      await expect(layer).toHaveClass(/driver-active-element/);
      await layer.click();
      const close = site.getByRole('button', { name: 'Close' });
      await expect(close).toHaveClass(/driver-active-element/);
      await close.click();
      if (view === 'unknown') {
        await expect(panel.getByRole('status')).toContainText('CyclOSM 已选中，图层面板已收起');
        await expect(panel.getByText(requirements[2].result, { exact: true })).toBeVisible();
        await panel.getByRole('button', { name: '确认这项已完成' }).evaluate(button => (button as HTMLButtonElement).click());
      }
      await expect(panel.getByRole('status')).toContainText(changed ? '地图位置或缩放已变化。' : '已完成。');
      expect(calls[2]?.verifiedRequirements).toEqual([0]);
      const final = calls[2]?.page.nodes;
      expect(final?.find(node => node.label === 'Map Layers')?.expanded).toBe(false);
      expect(final?.find(node => node.label === 'Map center')?.unchanged).toBe(view === 'unknown' ? undefined : view !== 'moved');
      expect(final?.find(node => node.label === 'Map zoom')?.unchanged).toBe(view === 'unknown' ? undefined : view !== 'zoomed');
      expect(JSON.stringify(final)).not.toMatch(/48\.85660|48\.86000/);
      expect(calls).toHaveLength(changed ? 4 : 3);
    } finally {
      await closeMock();
    }
  });
}

test('一次成功搜索可复用站内用词，换包后重新核对文件', async ({ extension: { panel, activate } }) => {
  const origin = 'https://packages.example';
  const calls: GuideRequest[] = [];
  const term = 'Windows x64';
  const query = 'win_amd64';
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    const requirements = [{ quote: input.goal, result: '找到对应安装包', source: 'point' }];
    const files = input.page.nodes.find(node => node.role === 'tabpanel');
    if (!files) {
      const tab = input.page.nodes.find(node => node.role === 'button' && node.label === 'Release files')!;
      return { kind: 'highlight', targetId: tab.id, instruction: '打开 Release files。', requirements };
    }
    const version = input.goal.includes('3.11') ? 'cp311' : 'cp312';
    const target = input.reads.flatMap(read => read.nodes).find(node => node.role === 'link' && node.label.includes(version));
    if (!target) return { kind: 'observe', queries: [{ type: 'search', query, region: files.id }], requirements };
    const lookup = input.goal.includes('猜词') ? { term, query: 'untested' } : undefined;
    return { kind: 'point', targetId: target.id, scopeId: files.id, lookup, requirements };
  }, undefined, true);
  const memory = () => panel.evaluate(async () => {
    const key = 'guide-experience-map-v2';
    return (await Reflect.get(globalThis, 'chrome').storage.local.get(key))[key] as ExperienceMap | undefined;
  });
  try {
    await panel.context().route(origin + '/*', route => {
      const name = new URL(route.request().url()).pathname.slice(1);
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
        <main><h1>${name}</h1>
          <button id="open" onclick="document.querySelector('#files').hidden = false; location.hash = 'files'">Release files</button>
          <section id="files" role="tabpanel" aria-label="Release files" hidden>
            <div style="height:1100px"></div>
            <a id="cp312" href="/files/a">${name}-cp312-win_amd64.whl</a>
            <a id="cp311" href="/files/b">${name}-cp311-win_amd64.whl</a>
          </section>
        </main>${name === 'Second' ? '<div hidden>' + '<span></span>'.repeat(6_050) + '</div>' : ''}` });
    });
    async function run(name: string, version: string, enabled: boolean, extra = '') {
      const firstCall = calls.length;
      await panel.getByText('模型设置', { exact: true }).click();
      await panel.getByRole('checkbox', { name: '使用导航经验' }).setChecked(enabled);
      await panel.getByText('模型设置', { exact: true }).click();
      const site = await startGuide(panel, activate, `${origin}/${name}`, `指出 ${name} 在 ${term} 上适配 ${version} 的安装包${extra}`);
      await expect(site.locator('#open')).toHaveClass(/driver-active-element/);
      await site.locator('#open').click();
      await expect(site.locator(version === '3.11' ? '#cp311' : '#cp312')).toHaveClass(/driver-active-element/);
      await expect(panel.getByRole('status')).toContainText('已完成');
      await site.close();
      return calls.slice(firstCall);
    }

    await run('First', '3.12', true, '，猜词');
    expect((await memory())?.lookups ?? []).toEqual([]);
    expect(await run('First', '3.12', true)).toHaveLength(3);
    await expect.poll(memory).toMatchObject({ lookups: [
      { site: 'packages.example', panel: { role: 'tabpanel', label: 'Release files' }, term, query },
    ] });
    expect(JSON.stringify(await memory())).not.toMatch(/\.whl|First|cp312/);

    expect(await run('Second', '3.11', false)).toHaveLength(3);
    const warm = await run('Second', '3.11', true);
    expect(warm).toHaveLength(2);
    expect(warm[0].reads).toEqual([]);
    expect(warm[1].reads[0]?.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Second-cp311-win_amd64.whl' }),
      expect.objectContaining({ label: 'Second-cp312-win_amd64.whl' }),
    ]));
  } finally {
    await closeMock();
  }
});

test('复用表头一致的搜索经验，两个表格同样匹配时回到普通搜索', async ({ extension: { panel, activate } }) => {
  const origin = 'https://tables.example';
  const query = 'Windows installer';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    const title = input.page.nodes.find(node => node.role === 'heading' && /^Release /.test(node.label))?.label;
    const readNodes = input.reads.flatMap(read => read.nodes);
    const table = readNodes.find(node => node.role === 'table' && node.label === title);
    const platform = input.goal.includes('ARM64') ? 'ARM64' : 'x64';
    const target = table && readNodes.find(node => node.role === 'link' && node.region === table.id && node.label.includes(platform));
    const requirements = [{ quote: input.goal, result: '找到附件', source: 'point' }];
    return table && target ? { kind: 'point', targetId: target.id, scopeId: table.id, requirements }
      : { kind: 'observe', queries: [{ type: 'search', query }], requirements };
  }, undefined, true);
  try {
    await panel.context().route(origin + '/*', route => {
      const name = new URL(route.request().url()).pathname.slice(1);
      const columns = ['File', 'Platform', 'Description', 'Size', 'Signature', 'SBOM', 'GPG',
        name === 'changed' ? 'SHA-256' : 'MD5'];
      const headers = '<thead><tr>' + columns.map(column =>
        column === 'Signature' ? '<th colspan="2">Signature</th>' : '<th>' + column + '</th>').join('') + '</tr></thead>';
      const table = (version: string) => {
        const rows = ['x64', 'ARM64'].map(platform => `<tr><td><div class="file-name">
          <a id="${version}-${platform}" href="/downloads/${version}-${platform}.exe">Windows installer<br>${platform} (${version})</a>
          </div></td><td>Windows</td>${'<td></td>'.repeat(7)}</tr>`).join('');
        return `<table><caption>Release ${version}</caption>${headers}<tbody>${rows}</tbody></table>`;
      };
      return route.fulfill({ contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><style>html { overflow-y: scroll; } .file-name { line-height: 32px; }</style>
          <main><h1>Release ${name}</h1><div style="height:1400px"></div>
          ${table(name)}${name === 'ambiguous' ? table('other') : ''}</main>` });
    });
    async function run(name: string) {
      const firstCall = calls.length;
      const platform = name === 'old' ? 'x64' : 'ARM64';
      const site = await startGuide(panel, activate, `${origin}/${name}`, `指出 ${name} 的 Windows installer 中的 ${platform} 版本`);
      const link = site.locator(`#${name}-${platform}`);
      await expect(link).toHaveClass(/driver-active-element/);
      expect(await link.evaluate(element => {
        const box = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })).toBe(false);
      await expect(panel.getByRole('status')).toContainText('已完成');
      await site.close();
      return calls.slice(firstCall);
    }
    const first = await run('old');
    expect(first).toHaveLength(2);
    expect(first[0].page.nodes.some(node => node.role === 'table')).toBe(false);
    await expect.poll(() => panel.evaluate(async () => {
      const key = 'guide-experience-map-v2';
      const map = (await Reflect.get(globalThis, 'chrome').storage.local.get(key))[key] as ExperienceMap | undefined;
      return map?.lookups;
    })).toMatchObject([{ site: 'tables.example', query,
      panel: { role: 'table', label: 'File / Platform / Description / Size / Signature ×2 / SBOM / GPG / MD5' } }]);

    expect(await run('new')).toHaveLength(1);
    const ambiguous = await run('ambiguous');
    expect(ambiguous).toHaveLength(2);
    expect(ambiguous[0].reads).toEqual([]);
    const changed = await run('changed');
    expect(changed).toHaveLength(2);
    expect(changed[0].reads).toEqual([]);
  } finally {
    await closeMock();
  }
});

test('已指向终点但收到下一步指令时，原地复核并收尾', async ({ extension: { panel, activate } }) => {
  const url = 'https://reader.example/release';
  const goal = '指出发行说明链接，留在当前页面';
  const calls: GuideRequest[] = [];
  const closeMock = await mockModel(panel, key, async input => {
    calls.push(input);
    const query = { type: 'search', query: 'Release notes' } as const;
    const target = input.reads.flatMap(read => read.nodes).find(node => node.role === 'link' && node.label === 'Release notes');
    if (!target) return { kind: 'observe', queries: [query] };
    if (input.finishOnly && input.previous?.target?.id === target.id) return { kind: 'point', targetId: target.id };
    return { kind: 'highlight', targetId: target.id, instruction: '已经找到 Release notes，停在这里即可。',
      requirements: [{ quote: goal, source: 'point', result: '找到 Release notes 链接' }] };
  });
  try {
    await panel.context().route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
      <main><h1>Project release</h1><div style="height:1300px"></div>
        <a id="notes" href="/notes">Release notes</a><div style="height:550px"></div></main>` }));
    const site = await startGuide(panel, activate, url, goal);
    await expect(panel.getByRole('status')).toHaveText('已完成。找到 Release notes 链接。');
    await expect(site.locator('#notes')).toHaveClass(/driver-active-element/);
    await expect(site).toHaveURL(url);
    expect(calls).toHaveLength(3);
    expect(calls[2].previous?.target?.label).toBe('Release notes');
    expect(calls[2].finishOnly).toBe(true);
  } finally {
    await closeMock();
  }
});
