/**
 * 【它是干什么的】
 * 单轮引导的「页面证据池与补看去重器」，统一管理当前快照里的元素编号和增量补看记录，避免模型反复查询同一区域浪费额度。
 * 【谁会用到它】
 * `session.ts` 在每轮观察中用 `createRoundEvidence` 和 `queryKey` 管理证据；`model-round.ts` 复用其实例执行纠错补看。
 * 【核心做的事】
 * - 查询归一化去重：通过 `queryKey` 规范化 `search`/`region`/`inspect` 三类查询，`newQueries` 过滤已查项并限制单次最多 3 条且不超总上限。
 * - 统一管理节点与补看记录：把首次快照和后续补看结果合并进 `nodes` 映射表，供核验与决策按编号查找控件。
 * - 支持取消与换页重置：读取前后检查 `AbortSignal`（异步取消信号），失败的查询同样登记防重复试探，重采快照时用 `reset` 彻底清空旧代次数据。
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
