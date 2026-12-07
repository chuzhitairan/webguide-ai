import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { sharedLookupPath } from '../src/shared-lookup.js';
import { openSharedLookupStore } from '../src/shared-lookup-store.js';

it('同步不同站点的三类经验，并继续服务 v0.0.8', async () => {
  const app = createApp(undefined, undefined, undefined, openSharedLookupStore(':memory:'));
  const site = 'editor.example';
  const lookup = { site, term: '导出', query: 'Export', panel: { role: 'region', label: 'Design' } };
  const entrance = { kind: 'entrance', site, subjectRole: 'treeitem', panel: lookup.panel,
    control: { role: 'button', label: 'Export' }, intents: [['导出']] };
  const heading = { kind: 'heading', site, caption: '文字大小', option: '大', direction: 'increased', beforePx: 24 };
  const legacy = { site: 'www.python.org', term: 'Windows installer', query: 'Windows installer',
    panel: { role: 'table', label: 'File / Platform / MD5' } };
  const post = (payload: object) => app.inject({ method: 'POST', url: sharedLookupPath, payload });
  const list = (host: string, version: number) => app.inject({
    url: sharedLookupPath, query: { site: host, version: String(version) },
  });
  try {
    for (const entry of [lookup, entrance, heading, legacy, { ...entrance, site: legacy.site }]) {
      expect((await post(entry)).statusCode).toBe(200);
    }
    const published = (await list(site, 2)).json();
    expect(published).toMatchObject({ site, version: 2, entries: expect.arrayContaining([
      expect.objectContaining(lookup), expect.objectContaining(entrance), expect.objectContaining(heading),
    ]) });
    expect(published.entries).toHaveLength(3);
    expect((await list('other.example', 2)).json().entries).toEqual([]);
    expect((await list('www.python.org', 1)).json()).toMatchObject({ version: 1, entries: [legacy] });
    expect((await post({ ...entrance, repeats: ['private digest'] })).statusCode).toBe(400);
    expect((await post({ ...heading, path: '/private/workspace' })).statusCode).toBe(400);
  } finally {
    await app.close();
  }
});
