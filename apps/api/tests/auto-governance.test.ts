import { describe, expect, it } from 'vitest';
import type { SharedExperienceInput } from '@webguide/shared/shared-lookup';
import {
  defaultAutoGovernanceConfig,
  hasAutoPromoteConflict,
  isHighRiskCandidate,
  observerFromRequest,
  readAutoGovernanceConfig,
} from '../src/governance/auto-governance.js';

const hex = (char: string) => char.repeat(64);

describe('自动治理纯规则策略（配置 / 防刷摘要 / 高危拦截 / 路线冲突）', () => {
  it('解析自动治理环境变量并校验独立来源下限', () => {
    expect(readAutoGovernanceConfig({})).toEqual(defaultAutoGovernanceConfig);
    expect(readAutoGovernanceConfig({ WG_AUTO_GOVERNANCE_ENABLED: '1' })).toMatchObject({
      enabled: true,
      minPromoteSources: 3,
    });
    expect(readAutoGovernanceConfig({ WG_AUTO_GOVERNANCE_ENABLED: '1', WG_AUTO_PROMOTE_MIN_SOURCES: '5' })).toMatchObject({
      enabled: true,
      minPromoteSources: 5,
    });
    expect(() => readAutoGovernanceConfig({ WG_AUTO_PROMOTE_MIN_SOURCES: '1' })).toThrow(/2 到 20/);
    expect(() => readAutoGovernanceConfig({ WG_AUTO_PROMOTE_MIN_SOURCES: 'abc' })).toThrow(/2 到 20/);
  });

  it('对来源 IP 与安装 ID 做域分离哈希且不暴露明文', () => {
    const first = observerFromRequest('203.0.113.10', '11111111-1111-4111-8111-111111111111');
    const sameIpDiffInstall = observerFromRequest('203.0.113.10', '22222222-2222-4222-8222-222222222222');
    const diffIpSameInstall = observerFromRequest('203.0.113.11', '11111111-1111-4111-8111-111111111111');
    const noInstall = observerFromRequest('203.0.113.12');

    expect(first.sourceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.installHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.sourceHash).not.toContain('203.0.113.10');
    expect(first.sourceHash).toBe(sameIpDiffInstall.sourceHash);
    expect(first.installHash).not.toBe(sameIpDiffInstall.installHash);
    expect(first.installHash).toBe(diffIpSameInstall.installHash);
    expect(first.sourceHash).not.toBe(diffIpSameInstall.sourceHash);
    expect(noInstall.sourceHash).not.toBe(noInstall.installHash);
  });

  it('拦截中英文高危破坏性/资金/认证操作，放行普通无害导航线索', () => {
    const safeLookup: SharedExperienceInput = {
      site: 'docs.example', term: 'Windows installer', query: 'win_amd64', panel: { role: 'table', label: 'Files' },
    };
    const safeInteraction: SharedExperienceInput = {
      site: 'app.example', kind: 'interaction',
      steps: [{ control: { role: 'switch', label: '深色模式' }, field: 'checked', before: false, after: true }],
    };
    const zhDelete: SharedExperienceInput = {
      site: 'app.example', kind: 'entrance', subjectRole: 'row',
      panel: { role: 'dialog', label: '项目设置' }, control: { role: 'button', label: '删除项目' },
    };
    const enCheckout: SharedExperienceInput = {
      site: 'shop.example', kind: 'entrance', subjectRole: 'region',
      panel: { role: 'region', label: 'Order summary' }, control: { role: 'button', label: 'Proceed to checkout' },
    };
    const enLogout: SharedExperienceInput = {
      site: 'app.example', kind: 'interaction',
      steps: [{ control: { role: 'menuitem', label: 'Sign out' }, field: 'expanded', before: true, after: false }],
    };
    const safeHeading: SharedExperienceInput = {
      site: 'docs.example', kind: 'heading', caption: '阅读字号', option: '大号',
      direction: 'increased', beforePx: 16,
    };
    const riskyHeading: SharedExperienceInput = {
      site: 'docs.example', kind: 'heading', caption: '清空样式', option: '默认',
      direction: 'decreased', beforePx: 20,
    };
    const riskyIntentEntrance: SharedExperienceInput = {
      site: 'app.example', kind: 'entrance', subjectRole: 'region',
      panel: { role: 'region', label: '安全中心' }, control: { role: 'button', label: '前往设置' },
      intents: [['修改密码']],
    };
    const riskyNavHop: SharedExperienceInput = {
      kind: 'navigation', site: 'app.example', key: hex('a'),
      navigation: [{ control: { role: 'link', label: 'Delete repository' }, scopeKey: hex('b'), destinationKey: hex('c'), titleKey: hex('d') }],
      steps: [{ control: { role: 'checkbox', label: 'Confirm' }, field: 'checked', before: false, after: true }],
    };

    expect(isHighRiskCandidate(safeLookup)).toBe(false);
    expect(isHighRiskCandidate(safeInteraction)).toBe(false);
    expect(isHighRiskCandidate(safeHeading)).toBe(false);
    expect(isHighRiskCandidate(zhDelete)).toBe(true);
    expect(isHighRiskCandidate(enCheckout)).toBe(true);
    expect(isHighRiskCandidate(enLogout)).toBe(true);
    expect(isHighRiskCandidate(riskyHeading)).toBe(true);
    expect(isHighRiskCandidate(riskyIntentEntrance)).toBe(true);
    expect(isHighRiskCandidate(riskyNavHop)).toBe(true);
  });

  it('识别跨页同按钮不同目的地冲突与同名查找词分歧，允许同一经验逻辑 ID 升级', () => {
    const activeNav: SharedExperienceInput & { id: string } = {
      id: hex('1'), kind: 'navigation', site: 'docs.example', key: hex('a'),
      navigation: [{ control: { role: 'link', label: 'Settings' }, scopeKey: hex('b'), destinationKey: hex('c'), titleKey: hex('d') }],
      steps: [{ control: { role: 'checkbox', label: 'Compact mode' }, field: 'checked', before: false, after: true }],
    };
    const conflictingNav: SharedExperienceInput = {
      kind: 'navigation', site: 'docs.example', key: hex('a'),
      navigation: [{ control: { role: 'link', label: 'Settings' }, scopeKey: hex('b'), destinationKey: hex('e'), titleKey: hex('f') }],
      steps: [{ control: { role: 'checkbox', label: 'Compact mode' }, field: 'checked', before: false, after: true }],
    };
    const activeLookup: SharedExperienceInput & { id: string } = {
      id: hex('2'), site: 'docs.example', term: 'Export CSV', query: 'export csv', panel: { role: 'region', label: 'Toolbar' },
    };
    const conflictingLookup: SharedExperienceInput = {
      site: 'docs.example', term: 'export csv', query: 'download report', panel: { role: 'region', label: 'Toolbar' },
    };
    const conflictingPanelLookup: SharedExperienceInput = {
      site: 'docs.example', term: 'Export CSV', query: 'export csv', panel: { role: 'region', label: 'Sidebar' },
    };
    const unrelatedLookup: SharedExperienceInput = {
      site: 'docs.example', term: 'Dark theme', query: 'appearance', panel: { role: 'region', label: 'Settings' },
    };

    expect(hasAutoPromoteConflict([activeNav, activeLookup], conflictingNav, hex('9'))).toBe(true);
    expect(hasAutoPromoteConflict([activeNav, activeLookup], conflictingNav, hex('1'))).toBe(false);
    expect(hasAutoPromoteConflict([activeNav, activeLookup], conflictingLookup, hex('8'))).toBe(true);
    expect(hasAutoPromoteConflict([activeNav, activeLookup], conflictingPanelLookup, hex('6'))).toBe(true);
    expect(hasAutoPromoteConflict([activeNav, activeLookup], unrelatedLookup, hex('7'))).toBe(false);
  });
});
