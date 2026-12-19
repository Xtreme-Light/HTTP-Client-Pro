/**
 * ResponsePane 运行时审计：空闲 / 执行中 / 失败时 console 安静；成功后的两个页签、
 * 查找栏（有匹配 / 无匹配）、查看历史运行里的每个按钮点了都有效果。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import ResponsePane from './ResponsePane.vue';
import { useRequestsStore, type StartRunMeta } from '../stores/requests';
import { auditButtons, auditOutputOnly, formatProblems, type AuditReport, type AuditSession } from '../test/audit';
import { mountAttached, settle } from '../test/mount';
import { buttonByText } from '../test/dom';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

// happy-dom 没有布局：查找定位用的 scrollIntoView 用桩替代
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

type Prepare = (pinia: Pinia, wrapper: VueWrapper<any>) => Promise<void> | void;

async function setup(prepare: Prepare): Promise<AuditSession> {
  localStorage.clear();
  const { wrapper, capture, pinia } = mountAttached(ResponsePane);
  await prepare(pinia, wrapper);
  await settle();
  return { wrapper, capture };
}

const META: StartRunMeta = {
  identityKey: '/ws/a.http::A',
  name: 'A',
  method: 'GET',
  target: 'http://x.test/api',
  filePath: '/ws/a.http',
  source: 'GET http://x.test/api\nAuthorization: token-xyz\n',
};
const RESPONSE = {
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: '{"token": "abc-token-1", "token2": "abc-token-2"}',
  elapsed_ms: 12,
  url: 'http://x.test/api',
};

/** 记一次运行；不给 status 表示停在「执行中」 */
function startRun(status?: number): { requestId: string; runId: string } {
  const store = useRequestsStore();
  const run = store.startRun(META);
  if (status !== undefined) store.finishOk(run.requestId, run.runId, RESPONSE as never);
  return run;
}

const idle: Prepare = () => {};
const running: Prepare = () => {
  startRun();
};
const failed: Prepare = () => {
  const store = useRequestsStore();
  const run = startRun();
  store.finishError(run.requestId, run.runId, '连接被拒绝');
};
const done: Prepare = () => {
  startRun(200);
};

const requestTab: Prepare = async (_pinia, wrapper) => {
  startRun(200);
  await settle();
  await buttonByText(wrapper, 'Request').trigger('click');
};

async function openFind(wrapper: VueWrapper<any>, query: string): Promise<void> {
  window.dispatchEvent(new Event('shortcut:response-find'));
  await settle();
  await wrapper.find('input.find-input').setValue(query);
}

const findWithMatches: Prepare = async (_pinia, wrapper) => {
  startRun(200);
  await settle();
  await openFind(wrapper, 'token');
};

const findNoMatch: Prepare = async (_pinia, wrapper) => {
  startRun(200);
  await settle();
  await openFind(wrapper, '没有这个词-zzz');
};

/** 同一个请求执行过两次，正在看较早的那次 */
const viewingHistory: Prepare = () => {
  const store = useRequestsStore();
  const first = startRun(200);
  startRun(200);
  store.viewRun(first.requestId, first.runId);
};

describe('ResponsePane 审计', () => {
  /** 没有按钮的状态：只要求 console 安静 */
  for (const [state, prepare] of [['空闲', idle], ['执行中', running], ['失败', failed]] as const) {
    it(`${state}：没有可点的按钮，console 安静`, async () => {
      const problems = await auditOutputOnly({ state, setup: () => setup(prepare) });
      expect(problems).toEqual([]);
    });
  }

  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document），结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  const states: [string, Prepare][] = [
    ['成功响应（Console 页签）', done],
    ['成功响应（Request 页签）', requestTab],
    ['查找栏打开且有匹配', findWithMatches],
    ['查找栏打开但没有匹配', findNoMatch],
    ['查看历史运行', viewingHistory],
  ];
  async function run(state: string, prepare: Prepare): Promise<AuditReport> {
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({ state, setup: () => setup(prepare) });
      reports.set(state, report);
    }
    return report;
  }

  for (const [state, prepare] of states) {
    it(`${state}：每个按钮点了都有效果，console 安静`, async () => {
      const report = await run(state, prepare);
      expect(formatProblems(report.problems)).toBe('');
      expect(report.paths.length).toBeGreaterThan(0);
    });
  }

  it('没有匹配时「上一个 / 下一个」是禁用的，不是点了没反应', async () => {
    const { wrapper } = await setup(findNoMatch);
    expect(buttonByText(wrapper, '↑').attributes('disabled')).toBeDefined();
    expect(buttonByText(wrapper, '↓').attributes('disabled')).toBeDefined();
  });

  it('审计确实走到了两个页签、查找栏和历史条里', async () => {
    const paths: string[] = [];
    for (const [state, prepare] of states) paths.push(...(await run(state, prepare)).paths);
    const labels = paths.join('\n');
    for (const label of ['Console', 'Request', '上一个匹配', '下一个匹配', '关闭查找', '回到最近一次']) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
  });
});
