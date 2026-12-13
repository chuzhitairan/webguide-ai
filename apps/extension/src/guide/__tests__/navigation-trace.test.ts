import { expect, test, vi } from 'vitest';
import { interactionKeys, interactionPageKey, matchesNavigation, sharedNavigationHop, verifiedNavigation } from '../interaction-experience.js';
import { createNavigationTrace } from '../navigation-trace.js';

const origin = 'https://manual.example';
const start = { id: 'start', tabId: 4, address: origin + '/overview', viaLink: false };
const link = { source: start.address, destination: origin + '/details?section=layout#options',
  control: { role: 'link', label: 'Layout options' } };
const arrival = { id: 'details', tabId: start.tabId, address: origin + '/details/?section=layout#options',
  viaLink: false, serverRedirect: true };

test('服务器只调整尾斜杠时，分别保存链接与实际到达的地址摘要', async () => {
  const reportArrival = vi.fn();
  const trace = createNavigationTrace(true, reportArrival);
  trace.attach(start);
  trace.acted(link, true);
  expect(trace.attach(arrival)).toBe(true);
  trace.observe('Layout options', true);
  expect(reportArrival).toHaveBeenCalledWith({ ...link, destination: arrival.address });

  const goal = '打开布局说明并勾选紧凑视图';
  const terminal = await interactionKeys(arrival.address, goal);
  const learned = await trace.learned({ ...terminal!, site: 'manual.example', steps: [] }, goal);
  const hop = learned?.navigation?.[0];
  expect(hop).toMatchObject({ linkKey: await interactionPageKey(link.destination), destinationKey: terminal?.pageKey });
  const expected = await sharedNavigationHop(hop!);
  const observed = await verifiedNavigation(link, 'Layout options', arrival.address);
  expect(await matchesNavigation(expected!, observed)).toBe(true);
  expect(await matchesNavigation(expected!, await verifiedNavigation(link, 'Other options', arrival.address))).toBe(false);
  expect(await matchesNavigation(expected!, await verifiedNavigation(link, 'Layout options'))).toBe(false);
});

test.each([
  { ...arrival, address: origin + '/other/?section=layout#options' },
  { ...arrival, address: origin + '/details/?section=theme#options' },
  { ...arrival, address: origin + '/details/?section=layout#other' },
  { ...arrival, address: 'https://other.example/details/?section=layout#options' },
  { ...arrival, serverRedirect: false, viaLink: true },
])('地址或跳转类型不符时不保留已核验路线', document => {
  const reportArrival = vi.fn();
  const trace = createNavigationTrace(true, reportArrival);
  trace.attach(start);
  trace.acted(link, true);
  expect(trace.attach(document)).toBe(false);
  trace.observe('Layout options', true);
  expect(trace.lastArrival()).toBeUndefined();
  expect(reportArrival).not.toHaveBeenCalled();
});
