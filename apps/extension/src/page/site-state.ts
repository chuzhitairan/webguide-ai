/**
 * 【它是干什么的】
 * 特定站点（当前为 OpenStreetMap 地图）的只读扩展状态适配器，用来补足网页缺乏标准 ARIA（无障碍语义属性）的面板与地图状态。
 * 【谁会用到它】
 * `entrypoints/guide-page.ts`（初始化后交给 `snapshot.ts` 做面板关联，并交给 `completion-proof.ts` 做终点状态核验）。
 * 【核心做的事】
 * - 读取只读状态与未变基线（`captureSiteState`）：检查地图图层抽屉是否展开，以及中心坐标和缩放级别是否未偏离初始值（只输出“是否未变”的真假结果，不上传坐标或网址）。
 * - 补全控件与面板绑定（`mapLayerControls`、`sitePanelElement`）：把地图图层按钮与对应关闭按钮关联到图层抽屉节点，让观察器能识别其开合。
 */
import type { Evidence } from '@webguide/shared/guide-protocol';
import { isVisibleTarget } from './locator.js';
import type { PanelForControl } from './panel-disclosure.js';

const mapLayersId = 1_000_000;

function isMapSite(document: Document) {
  return ['www.openstreetmap.org', 'openstreetmap.org'].includes(document.location.hostname);
}

function mapLayers(document: Document) {
  return document.querySelector('#map-ui > .layers-ui');
}

function mapView(location: Location) {
  const value = new URLSearchParams(location.hash.slice(1)).get('map');
  if (!value || !/^\d+(?:\.\d+)?\/-?\d+(?:\.\d+)?\/-?\d+(?:\.\d+)?$/.test(value)) return;
  const [zoom, latitude, longitude] = value.split('/').map(Number);
  if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) return { zoom, latitude, longitude };
}

// 站点状态只在当前文档内读取，观察结果不含地址或坐标。
export function captureSiteState(document: Document, allowBaseline: boolean): () => Evidence[] {
  const { location } = document;
  if (!isMapSite(document)) return () => [];
  const baseline = allowBaseline ? mapView(location) : undefined;
  const tolerance = 0.00002;
  return () => {
    if (!document.querySelector('#map')) return [];
    const current = mapView(location);
    const panel = mapLayers(document);
    const stateOnly = { viewport: false, available: false, stateOnly: true } as const;
    const states: Evidence[] = [];
    if (panel) states.push({ ...stateOnly, id: mapLayersId, role: 'region', label: 'Map Layers',
      expanded: isVisibleTarget(panel, document) });
    if (baseline && current) {
      const longitudeDelta = Math.abs(baseline.longitude - current.longitude);
      states.push({ ...stateOnly, id: mapLayersId + 1, role: 'status', label: 'Map center',
        unchanged: Math.abs(baseline.latitude - current.latitude) < tolerance
          && Math.min(longitudeDelta, 360 - longitudeDelta) < tolerance });
      states.push({ ...stateOnly, id: mapLayersId + 2, role: 'status', label: 'Map zoom', unchanged: baseline.zoom === current.zoom });
    }
    return states;
  };
}

// OSM 的同一个侧栏头可以关闭图层、图例或分享面板。只有它确实对应图层时才建立关联。
export function mapLayerControls(document: Document): PanelForControl | undefined {
  if (!isMapSite(document)) return;
  return control => {
    const opensLayers = control.matches('#map .control-layers a');
    if (!opensLayers && !control.matches('#map-ui > .sidebar-close-controls button.btn-close[aria-label]')) return;
    const container = document.getElementById('map-ui');
    const element = mapLayers(document);
    if (!container || !element) return;
    if (opensLayers || !isVisibleTarget(container, document) || isVisibleTarget(element, document)) {
      return { element, label: 'Map Layers' };
    }
  };
}

export function sitePanelElement(document: Document, id: number): Element | undefined {
  if (id === mapLayersId && isMapSite(document)) return mapLayers(document) ?? undefined;
}
