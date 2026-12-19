/**
 * 整个 App 的运行时审计：真实的标题栏、侧栏、标签栏、编辑器、请求集合、响应面板组装在一起，
 * 常见状态下的每个按钮点了都有效果，全程 console 安静。
 *
 * 单个组件的审计（*.audit.test.ts）里，按钮发出的「交给上层」的事件只能靠观察点看到；
 * 在这里它们由 App.vue 真正处理：切侧栏、开设置、开示例、另存为、检查更新。
 * 各个面板内部按钮的逐个审计在它们自己的审计文件里；这里只往下追两层（每次重放都要把整个应用挂一遍）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VueWrapper } from '@vue/test-utils';
import type { Pinia } from 'pinia';
import App from './App.vue';
import { useRequestsStore } from './stores/requests';
import { useWorkspaceStore } from './stores/workspace';
import { useEnvironmentStore } from './stores/environment';
import { fetchChangelog } from './lib/updates';
import { auditButtons, auditOutputOnly, formatProblems, mockCalls, type AuditReport, type AuditSession } from './test/audit';
import { freshPinia, mountAttached, settle, waitFor } from './test/mount';
import { recordWindowEvents } from './test/events';
import { resetVfs, vfs } from './test/vfs';
import { buttonByText } from './test/dom';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

vi.mock('./lib/backend/fs', async () => {
  const { vfs } = await import('./test/vfs');
  return { getFs: () => vfs.fs };
});

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ setZoom: async () => {} }),
}));

const tauriWindow = vi.hoisted(() => ({
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  isMaximized: vi.fn(async () => false),
  close: vi.fn(),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    ...tauriWindow,
    onCloseRequested: async () => () => {},
    destroy: async () => {},
  }),
}));

/** 执行走 useRunCurrent；审计只观察「触发了哪一次执行」 */
const runMock = vi.hoisted(() => ({ run: vi.fn(), rerun: vi.fn() }));
vi.mock('./composables/useRunCurrent', () => ({
  detectAdapter: () => ({}),
  setBackendAdapter: () => {},
  setParallelConfirmHandler: () => {},
  setSourceFlusher: () => {},
  useRunCurrent: () => ({ run: runMock.run, rerun: runMock.rerun }),
}));

vi.mock('./lib/backend', () => ({ detectAdapter: () => ({}) }));

// 版本号和更新日志会走 Tauri / 网络，换成 mock；检查更新保持真实实现
// （浏览器模式下的「检查更新失败」提示正是要审计的路径之一）
vi.mock('./lib/updates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/updates')>()),
  getAppVersion: vi.fn(async () => '0.6.0'),
  fetchChangelog: vi.fn(async () => []),
}));

type Prepare = (pinia: Pinia, wrapper: VueWrapper<any>) => Promise<void> | void;

async function setup(prepare: Prepare): Promise<AuditSession> {
  resetVfs();
  localStorage.clear();
  runMock.run.mockReset();
  runMock.rerun.mockReset();
  const pinia = freshPinia();
  const { wrapper, capture } = mountAttached(App, { pinia });
  await settle();
  // App.vue 交给自己的 window 事件（另存为、直达标签页设置）
  const appEvents = recordWindowEvents('app:save-as', 'app:open-tab-settings');
  await prepare(pinia, wrapper);
  await settle();
  // App 会在现场变化 300ms 后自动保存会话。先存一次：之后定时器再触发写进去的也是同一份内容，
  // 不会在审计到一半时被当成某个按钮的效果
  useWorkspaceStore(pinia).saveSession();
  return {
    wrapper,
    capture,
    pinia,
    probes: {
      fs: () => vfs.calls,
      run: mockCalls(runMock.run, runMock.rerun),
      appEvents: () => appEvents,
      // 「刷新」重新拉到的是同一份（空）更新日志，界面看不出变化，效果只在请求次数里
      changelog: mockCalls(vi.mocked(fetchChangelog)),
    },
  };
}

const firstLaunch: Prepare = () => {};

/** 侧栏里展开默认工作区，并打开其中一个文件 */
const fileOpen: Prepare = async (pinia, wrapper) => {
  vfs.files.set('/ws/a.http', '### 登录\nGET http://a.local/login\n');
  await wrapper.find('.root-node').trigger('click');
  await settle();
  await wrapper.find('[role="treeitem"][title$="a.http"]').trigger('click');
  await settle();
  // 等编辑器把行内运行按钮画出来
  await waitFor(() => wrapper.findAll('[aria-label="运行此请求"]').length > 0);
};

/** 空白区：单击不新建，等双击；键盘激活才新建（由 EditorTabBar.test.ts 单独验证） */
const inert = [{ button: /bar-blank/, reason: '标签栏空白区单击什么都不做，双击才新建标签页' }];

/** 每次重放都要把整个应用（含编辑器）挂一遍，比较慢 */
const AUDIT_TIMEOUT = 120_000;

describe('App 审计', () => {
  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document），结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  const states: [string, Prepare][] = [
    ['首次启动', firstLaunch],
    ['打开了一个文件', fileOpen],
  ];
  async function run(state: string, prepare: Prepare): Promise<AuditReport> {
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({ state, setup: () => setup(prepare), inert, maxDepth: 2 });
      reports.set(state, report);
    }
    return report;
  }

  for (const [state, prepare] of states) {
    it(`${state}：每个按钮点了都有效果，console 安静`, async () => {
      const report = await run(state, prepare);
      expect(formatProblems(report.problems)).toBe('');
      expect(report.paths.length).toBeGreaterThan(10);
    }, AUDIT_TIMEOUT);
  }

  it('审计确实覆盖到了「交给上层」的按钮和真实的请求执行入口', async () => {
    const paths: string[] = [];
    for (const [state, prepare] of states) paths.push(...(await run(state, prepare)).paths);
    const labels = paths.join('\n');
    for (const label of [
      '「工作区」', '「检查更新」', '「请求示例」', '「环境变量」', '「设置」', '「引入文件夹」', '「GET 请求示例」',
      '「a.http」', '「关闭 a.http」', '「运行此请求」',
      // 顶栏的「环境变量」点开的是环境变量页：页里的按钮要被逐个点到
      '「新建环境」', '「重命名环境 dev」', '「删除环境 dev」',
    ]) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
  }, AUDIT_TIMEOUT);

  it('首次启动是空白的：没有标签页，也没有落盘，console 安静', async () => {
    expect(await auditOutputOnly({ state: '首次启动', setup: () => setup(firstLaunch) })).toEqual([]);
    const { wrapper, pinia } = await setup(firstLaunch);
    expect(wrapper.findAll('.editor-tab')).toHaveLength(0);
    expect(useWorkspaceStore(pinia).tabs).toEqual([]);
    expect(vfs.calls.filter((c) => c.startsWith('write:') || c.startsWith('create:'))).toEqual([]);
  });

  it('点「检查更新」弹出失败提示（浏览器模式没有桌面壳），提示里说了下一步', async () => {
    const { wrapper } = await setup(firstLaunch);
    await wrapper.find('[aria-label="检查更新"]').trigger('click');
    await settle();
    expect(document.querySelector('.modal-title')?.textContent?.trim()).toBe('检查更新失败');
    expect(document.querySelector('.modal .field-hint')?.textContent).toContain('CNB 镜像');
  });

  it('「设置」打开设置标签页；设置页里的「关闭」把它关掉、回到编辑器', async () => {
    const { wrapper, pinia } = await setup(firstLaunch);
    await wrapper.find('[aria-label="设置"]').trigger('click');
    await settle();
    const ws = useWorkspaceStore(pinia);
    expect(ws.isSettingsActive).toBe(true);
    expect(wrapper.find('.settings-pane').exists()).toBe(true);

    await buttonByText(wrapper, '关闭').trigger('click');
    await settle();
    expect(ws.tabs).toEqual([]);
    expect(wrapper.find('.editor-pane').exists()).toBe(true);
  });

  it('「环境变量」打开环境变量标签页（替换编辑器）；标签页上的「关闭」把它关掉、回到编辑器', async () => {
    const { wrapper, pinia } = await setup(firstLaunch);
    // 悬停提示里能看到当前环境，不用打开页面去找
    expect(wrapper.find('[aria-label="环境变量"]').attributes('title')).toBe('环境变量（当前：dev）');

    await wrapper.find('[aria-label="环境变量"]').trigger('click');
    await settle();
    const ws = useWorkspaceStore(pinia);
    expect(ws.isEnvironmentActive).toBe(true);
    expect(wrapper.find('.env-pane').exists()).toBe(true);
    expect(wrapper.find('.editor-pane').exists()).toBe(false);
    // 再点一次顶栏按钮：已经开着就切回去，不会再开一个
    await wrapper.find('[aria-label="环境变量"]').trigger('click');
    await settle();
    expect(ws.tabs).toHaveLength(1);

    await wrapper.find('[aria-label="关闭 环境变量"]').trigger('click');
    await settle();
    expect(ws.tabs).toEqual([]);
    expect(wrapper.find('.editor-pane').exists()).toBe(true);
  });

  it('在环境变量页里添加的变量，马上能被请求解析到', async () => {
    const { wrapper, pinia } = await setup(firstLaunch);
    await wrapper.find('[aria-label="环境变量"]').trigger('click');
    await settle();
    await wrapper.find('[aria-label="新变量的名称"]').setValue('host');
    await wrapper.find('[aria-label="新变量的值"]').setValue('api.example.com');
    await buttonByText(wrapper, '添加变量').trigger('click');
    await settle();
    expect(useEnvironmentStore(pinia).resolve('host')).toBe('api.example.com');
    // 自动保存：重启之后还在
    expect(JSON.parse(localStorage.getItem('http-client-pro:envs')!)).toMatchObject({ dev: { host: 'api.example.com' } });
  });

  it('「工作区」开关：收起后侧栏消失，再点恢复', async () => {
    const { wrapper } = await setup(firstLaunch);
    const toggle = wrapper.find('.workspace-toggle');
    await toggle.trigger('click');
    await settle();
    expect(wrapper.find('.workspace-sidebar').exists()).toBe(false);
    expect(toggle.attributes('aria-pressed')).toBe('false');
    expect(toggle.attributes('title')).toBe('显示工作区');
    await toggle.trigger('click');
    await settle();
    expect(wrapper.find('.workspace-sidebar').exists()).toBe(true);
    expect(toggle.attributes('aria-pressed')).toBe('true');
  });

  it('打开的文件在目录树里标成「当前项」', async () => {
    const { wrapper } = await setup(fileOpen);
    expect(wrapper.find('[role="treeitem"][title$="a.http"]').attributes('aria-current')).toBe('true');
  });

  it('执行过一次请求后，请求集合里选中它，响应面板跟着显示结果；「执行该请求」重新执行', async () => {
    const { wrapper, pinia } = await setup(fileOpen);
    const store = useRequestsStore(pinia);
    const run = store.startRun({
      identityKey: '/ws/a.http::登录',
      name: '登录',
      method: 'GET',
      target: 'http://a.local/login',
      filePath: '/ws/a.http',
      source: '### 登录\nGET http://a.local/login\n',
    });
    store.finishOk(run.requestId, run.runId, { status: 200, headers: {}, body: '{"ok":true}', elapsed_ms: 5, url: '' } as never);
    await settle();
    expect(wrapper.find('.request-item .item-name').text()).toBe('登录');
    expect(wrapper.find('.response-pane .response-meta .chip').text()).toBe('200');
    runMock.rerun.mockClear();
    await wrapper.find('[aria-label="执行该请求"]').trigger('click');
    expect(runMock.rerun).toHaveBeenCalledWith(run.requestId);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
