/**
 * 单轮引导的页面证据池与增量补看去重管理器。
 *
 * 调用方：`session.ts`（创建实例并维护观察节点）、`model-round.ts`（复用实例执行纠错补看）。
 * 核心能力：以 `queryKey` 规范化 `search`/`region`/`inspect` 查询并限制单次最多 3 条且不超总量上限，合并快照与补看节点至只读 `nodes` 映射表；读取前后校验 `AbortSignal`（异步取消信号），失败查询同样登记防重，换页或重采时通过 `reset` 清空旧代次数据。
 */
import { guideReadLimit } from '@webguide/shared/guide-protocol';
import type { Evidence, ReadQuery, ReadResult } from '@webguide/shared/guide-protocol';

export function queryKey(query: ReadQuery) {
  switch (query.type) {
    case 'search': return JSON.stringify([query.type, query.region, query.query.trim().replace(/\s+/g, ' ').toLowerCase()]);
    case 'region': return JSON.stringify([query.type, query.id, Boolean(query.includeOffscreen)]);
    case 'inspect': return JSON.stringify([query.type, query.id, query.property]);
  }
}

/** 一次页面观察的编号和补看结果。重新采集后只使用当前观察的编号。 */
export function createRoundEvidence(initial: Evidence[], readPage: (queries: ReadQuery[]) => Promise<ReadResult[]>, signal: AbortSignal) {
  const reads: ReadResult[] = [];
  const queried = new Set<string>();
  const nodes = new Map(initial.map(node => [node.id, node]));

  function replaceNodes(current: Evidence[]) {
    nodes.clear();
    for (const node of current) nodes.set(node.id, node);
  }

  function addReads(results: ReadResult[]) {
    reads.push(...results);
    for (const item of results) {
      queried.add(queryKey(item.query));
      for (const node of item.nodes) nodes.set(node.id, node);
    }
  }

  function newQueries(queries: ReadQuery[]) {
    const seen = new Set(queried);
    return queries.filter(query => {
      const key = queryKey(query);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, Math.min(3, Math.max(0, guideReadLimit - reads.length)));
  }

  async function read(queries: ReadQuery[], accept: (result: ReadResult) => boolean = () => true) {
    signal.throwIfAborted();
    const results = await readPage(queries);
    signal.throwIfAborted();
    // 失效的控件编号可用于诊断。它的读取失败后不再作为证据交给模型。
    for (const query of queries) queried.add(queryKey(query));
    addReads(results.filter(accept));
    return results;
  }

  return { reads: reads as readonly ReadResult[], nodes: nodes as ReadonlyMap<number, Evidence>,
    addReads, newQueries, read, replaceNodes,
    reset(current: Evidence[]) {
      reads.length = 0;
      queried.clear();
      replaceNodes(current);
    },
  };
}
