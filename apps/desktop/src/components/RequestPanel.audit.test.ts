/**
 * RequestPanel 运行时审计：空面板、成功 / 失败 / 执行中的请求、历史下拉、三个对话框、清空确认
 * 里的每个按钮点了都有效果，全程 console 安静。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import RequestPanel from './RequestPanel.vue';
import { useRequestsStore, type StartRunMeta } from '../stores/requests';
import {
  auditButtons,
  auditOutputOnly,
  DISMISS_BUTTONS,
  formatProblems,
  mockCalls,
  type AuditReport,
  type AuditSession,
} from '../test/audit';
import { mountAttached, settle } from '../test/mount';
import { mountDialogHost, unmountDialogHost } from '../test/dialogs';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

/** 执行与并行询问都走 useRunCurrent；审计只看两个出口：rerun 被调用、并行询问的回答 */
const runMocks = vi.hoisted(() => ({
  parallelHandler: null as null | ((p: { message: string; resolve: (allow: boolean) => void }) => void),
  rerun: vi.fn(),
}));

vi.mock('../composables/useRunCurrent', () => ({
  setParallelConfirmHandler: (handler: typeof runMocks.parallelHandler) => {
    runMocks.parallelHandler = handler;
  },
  useRunCurrent: () => ({ rerun: runMocks.rerun }),
}));

/** 进入一个状态。parallelAnswer 收集并行询问的回答，作为「回答有没有送到」的观察点 */
type Prepare = (pinia: Pinia, wrapper: VueWrapper<any>, parallelAnswer: boolean[]) => Promise<void> | void;

async function setup(prepare: Prepare): Promise<AuditSession> {
  localStorage.clear();
  runMocks.rerun.mockReset();
  runMocks.parallelHandler = null;
  const { wrapper, capture, pinia } = mountAttached(RequestPanel);
  // 对话框宿主挂在被测组件之后：几个对话框叠着时，后挂的在上面（与 App.vue 里的顺序一致）
  await mountDialogHost();
  const parallelAnswer: boolean[] = [];
  await prepare(pinia, wrapper, parallelAnswer);
  await settle();
  return {
    wrapper,
    capture,
    probes: { rerun: mockCalls(runMocks.rerun), parallelAnswer: () => parallelAnswer },
  };
}

type Outcome = 'ok' | 'error' | 'running';

/** 记一次运行：name 是请求名，outcome 决定它停在什么状态 */
function addRun(name: string, target: string, outcome: Outcome, status = 200): void {
  const store = useRequestsStore();
  const meta: StartRunMeta = { identityKey: `k:${target}`, name, method: 'GET', target, filePath: null, source: '' };
  const { requestId, runId } = store.startRun(meta);
  if (outcome === 'ok') {
    store.finishOk(requestId, runId, { status, headers: {}, body: '', elapsed_ms: 12, url: target } as never);
  } else if (outcome === 'error') {
    store.finishError(requestId, runId, '连接被拒绝');
  }
}

const byLabel = (wrapper: VueWrapper<any>, label: string) => wrapper.find(`[aria-label="${label}"]`);

/** 三条请求：成功、失败、执行中 */
const mixed: Prepare = () => {
  addRun('登录', 'http://api.local/login', 'ok');
  addRun('删除用户', 'http://api.local/users/1', 'error');
  addRun('上传', 'http://api.local/upload', 'running');
};

/** 记下运行并等面板把它们画出来 */
async function seed(...runs: Parameters<typeof addRun>[]): Promise<void> {
  for (const run of runs) addRun(...run);
  await settle();
}

/** 历史下拉展开（默认选中的那条请求） */
const historyOpen: Prepare = async (_pinia, wrapper) => {
  await seed(['登录', 'http://api.local/login', 'ok'], ['登录', 'http://api.local/login', 'ok', 201]);
  await wrapper.find('.item-main .icon-btn').trigger('click');
};

/** 「修改运行配置」对话框，名称已经改过（没改动的话「保存」和「取消」结果相同） */
const configDialog: Prepare = async (_pinia, wrapper) => {
  await seed(['登录', 'http://api.local/login', 'ok']);
  await byLabel(wrapper, '修改运行配置').trigger('click');
  await wrapper.find('#cfg-name').setValue('登录（新）');
};

/** 「请求信息」对话框 */
const infoDialog: Prepare = async (_pinia, wrapper) => {
  await seed(['登录', 'http://api.local/login', 'ok']);
  await byLabel(wrapper, '查看请求信息').trigger('click');
};

/** 同一个请求还在执行，用户又点了一次执行 */
const parallelAsk: Prepare = async (_pinia, _wrapper, parallelAnswer) => {
  await seed(['登录', 'http://api.local/login', 'running']);
  runMocks.parallelHandler?.({
    message: '「登录」仍在执行中，是否并行发送？',
    resolve: (allow) => {
      parallelAnswer.push(allow);
    },
  });
};

const withNotice: Prepare = async () => {
  addRun('登录', 'http://api.local/login', 'ok');
  useRequestsStore().setNotice('请求「旧接口」的文件已被删除，记录保留在本次会话里。');
};

/** 只有一个关闭按钮的查看类对话框：关掉就够了 */
const dismiss = [
  ...DISMISS_BUTTONS,
  { button: /「关闭」$/, reason: '「请求信息」只是查看，关掉就行' },
];

describe('RequestPanel 审计', () => {
  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document 与 mock），结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  async function run(state: string, prepare: Prepare): Promise<AuditReport> {
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({ state, setup: () => setup(prepare), dismiss });
      reports.set(state, report);
    }
    return report;
  }

  const states: [string, Prepare][] = [
    ['三条请求：成功 / 失败 / 执行中', mixed],
    ['有提示条', withNotice],
    ['历史下拉展开', historyOpen],
    ['修改运行配置对话框', configDialog],
    ['请求信息对话框', infoDialog],
    ['并行询问', parallelAsk],
  ];

  it('空面板：没有按钮，console 安静', async () => {
    expect(await auditOutputOnly({ state: '空面板', setup: () => setup(() => {}) })).toEqual([]);
  });

  for (const [state, prepare] of states) {
    it(`${state}：每个按钮点了都有效果，console 安静`, async () => {
      const report = await run(state, prepare);
      expect(formatProblems(report.problems)).toBe('');
      expect(report.paths.length).toBeGreaterThan(0);
    });
  }

  it('审计确实走到了请求行、历史行、操作栏和对话框按钮里', async () => {
    const paths: string[] = [];
    for (const [state, prepare] of states) paths.push(...(await run(state, prepare)).paths);
    const labels = paths.join('\n');
    for (const label of [
      '清空', '关闭提示', '执行该请求', '查看请求信息', '修改运行配置', '回到最近一次',
      '取消', '并行发送', '保存', '关闭',
    ]) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
    expect(paths.some((p) => p.startsWith('div.item-main'))).toBe(true);
    expect(paths.some((p) => p.startsWith('div.history-row'))).toBe(true);
    // 清空确认是点「清空」之后才出现的，要沿着路径进去审计
    const confirmPaths = paths.filter((p) => p.includes('「清空」 →')).map((p) => p.slice(p.lastIndexOf('→') + 1));
    expect(confirmPaths).toContain(' button.btn「取消」');
    expect(confirmPaths).toContain(' button.btn.btn-danger「清空」');
  });
});

afterEach(() => {
  unmountDialogHost();
});
