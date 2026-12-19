/**
 * 真实浏览器模式下的点击审计 —— 像 `pnpm dev` 一样运行：不替换文件系统，也不替换更新检查。
 *
 * 各组件的 *.audit.test.ts 跑在「文件系统永远可用、永远成功」的替身上，所以抓不到
 * 「按钮依赖的能力在当前环境里根本不存在」这一类问题。真实出过的事：浏览器模式下的
 * 「引入文件夹」——没有文件系统，点了直接 return，什么都不说。
 *
 * 这里把整个 App 挂进真实 Chrome，保留真实的能力探测（没有桌面壳就是没有），
 * 只替换掉需要后端和 Tauri IPC 的部分，然后对每个可用的按钮真的点一下：
 * 必须至少有一样东西变化，或者它本来就处于选中状态，或者用例写明了它为什么没效果。
 * 右键菜单靠点击走不到，所以单独准备了几种「菜单开着」的状态。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import AuditHost from './test/fixtures/AuditHost.vue';
import {
  auditButtons,
  DISMISS_BUTTONS,
  formatProblems,
  mockCalls,
  onlyButtonOfDialog,
  type AuditOptions,
  type AuditReport,
  type AuditSession,
} from './test/audit';
import { mountApp, type AppHandle } from './test/browser/app';
import { click, clickElement, q } from './test/browser/interact';
import { mountAttached, settle, trackCleanup, unmountAll, waitFor } from './test/mount';

// 每个按钮都要把整个 App 重新挂一遍，真实浏览器里比 happy-dom 慢
vi.setConfig({ testTimeout: 600_000 });

/* ---------------- 只替换「测试环境里没有的东西」 ----------------
 * 文件系统（./lib/backend/fs）和更新检查（./lib/updates）保持真实实现：
 * 它们自己会探测有没有桌面壳，这里要审计的正是探测结果为「没有」时按钮的表现。 */

/** Tauri IPC 的最底层：浏览器模式里不存在，被调用就说明有代码没先判断环境 */
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => {
    throw new Error('浏览器模式里没有 Tauri IPC');
  }),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(async () => {
    throw new Error('浏览器模式里没有系统对话框');
  }),
  save: vi.fn(async () => {
    throw new Error('浏览器模式里没有系统对话框');
  }),
}));

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({
    setZoom: async () => {
      throw new Error('浏览器模式里没有 Tauri 窗口');
    },
  }),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async () => {
      throw new Error('浏览器模式里没有 Tauri 窗口');
    },
    minimize: async () => {},
    toggleMaximize: async () => {},
    isMaximized: async () => false,
    close: async () => {},
    destroy: async () => {},
  }),
}));

/** 执行请求要有后端；审计只观察「触发了哪一次执行」 */
const runMock = vi.hoisted(() => ({ run: vi.fn(), rerun: vi.fn() }));
vi.mock('./composables/useRunCurrent', () => ({
  detectAdapter: () => ({}),
  setBackendAdapter: () => {},
  setParallelConfirmHandler: () => {},
  setSourceFlusher: () => {},
  useRunCurrent: () => ({ run: runMock.run, rerun: runMock.rerun }),
}));
vi.mock('./lib/backend', () => ({ detectAdapter: () => ({}) }));

afterEach(() => {
  unmountAll();
});

type Prepare = (app: AppHandle) => Promise<void> | void;

/** 剪贴板写入次数。复制成功时界面上什么都不会变，效果只在剪贴板里——这是透传的观察点，不改变行为 */
function spyClipboard(): () => number {
  const clipboard = navigator.clipboard;
  const original = clipboard.writeText.bind(clipboard);
  let writes = 0;
  clipboard.writeText = ((...args: Parameters<typeof original>) => {
    writes++;
    return original(...args);
  }) as typeof original;
  trackCleanup(() => {
    clipboard.writeText = original;
  });
  return () => writes;
}

async function setup(prepare: Prepare): Promise<AuditSession> {
  localStorage.clear();
  runMock.run.mockClear();
  runMock.rerun.mockClear();
  const app = await mountApp(page);
  const clipboardWrites = spyClipboard();
  await prepare(app);
  await settle();
  return {
    wrapper: app.wrapper,
    capture: app.capture,
    pinia: app.pinia,
    probes: { run: mockCalls(runMock.run, runMock.rerun), clipboard: clipboardWrites },
  };
}

/** 编辑器里第一条请求行。右键点在注释行上不会弹菜单：编辑器的右键菜单只认请求块里的行 */
function firstRequestLine(): HTMLElement {
  const line = [...document.querySelectorAll<HTMLElement>('.cm-line')].find((el) =>
    /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s/.test(el.textContent ?? ''),
  );
  if (!line) throw new Error('编辑器里找不到请求行');
  return line;
}

/**
 * 在某个元素中间右键。坐标取元素的真实位置：编辑器的右键菜单只在该坐标落在某个请求块上时才打开，
 * 坐标随便给一个就可能什么都不弹。
 */
function rightClickOn(target: string | Element): void {
  const el = typeof target === 'string' ? q(target) : target;
  const rect = el.getBoundingClientRect();
  el.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: Math.round(rect.left + Math.min(40, rect.width / 2)),
      clientY: Math.round(rect.top + rect.height / 2),
    }),
  );
}

/** 从标题栏的「请求示例」菜单里打开第一个示例（浏览器模式里没有磁盘文件可开） */
async function openExample(): Promise<void> {
  await click('[aria-label="请求示例"]');
  await settle();
  clickElement(q('.menu .menu-item'));
  // 等示例标签页和编辑器里的行内运行按钮画出来
  await waitFor(() => document.querySelectorAll('[aria-label="运行此请求"]').length > 0);
  await settle();
}

/** 标签栏空白区：单击不新建，双击才新建标签页（由 EditorTabBar.test.ts 单独验证） */
const inert = [{ button: /bar-blank/, reason: '标签栏空白区单击什么都不做，双击才新建标签页' }];

/** 只审计开着的那个右键菜单里的条目，以及它们点开的东西 */
const MENU_ONLY = '.menu .menu-item';

/**
 * 提示框里唯一的「确定」：看完关掉就是它的全部作用。只豁免「整个对话框只有这一个按钮」的情况——
 * 确认框、输入框里的「确定」必须真的做事。
 */
const dismiss: NonNullable<AuditOptions['dismiss']> = [
  ...DISMISS_BUTTONS,
  { button: /「确定」$/, reason: '提示框只有「确定」一个按钮：看完关掉', when: onlyButtonOfDialog },
];

const states: [string, Prepare, Pick<AuditOptions, 'maxDepth' | 'scope'>][] = [
  ['首次启动', () => {}, { maxDepth: 2 }],
  ['打开了一个请求示例', openExample, { maxDepth: 2 }],
  [
    '示例标签页的右键菜单',
    async () => {
      await openExample();
      rightClickOn('.editor-tab.active .tab-select');
    },
    { maxDepth: 2, scope: MENU_ONLY },
  ],
  // 「保存」「另存为」只在文件类标签页的右键菜单里出现；浏览器模式里没有磁盘文件，但未命名标签页不需要文件系统
  [
    '未命名标签页的右键菜单',
    async (app) => {
      await app.workspace.createUntitledTab();
      await settle();
      rightClickOn('.editor-tab.active .tab-select');
    },
    { maxDepth: 2, scope: MENU_ONLY },
  ],
  [
    '标签栏空白处的右键菜单',
    () => {
      rightClickOn('.bar-blank');
    },
    { maxDepth: 2, scope: MENU_ONLY },
  ],
  [
    '目录树空白处的右键菜单',
    () => {
      rightClickOn('.tree-container');
    },
    { maxDepth: 2, scope: MENU_ONLY },
  ],
  [
    '编辑器里的右键菜单',
    async () => {
      await openExample();
      rightClickOn(firstRequestLine());
    },
    { maxDepth: 2, scope: MENU_ONLY },
  ],
];

describe('真实浏览器模式：每个按钮点了都有反应', () => {
  // 审计器在真实浏览器里也得抓得住问题按钮，否则上面的通过说明不了任何事。
  // 这个自检曾在真实浏览器里失败：一次点击带出的 DOMActivate 被当成组件发出的自定义事件，
  // 于是每个按钮都像「点了有效果」。
  it('审计器自检：「绑了处理函数却不生效」的按钮要被报出来，正常的按钮不误报', async () => {
    const report = await auditButtons({
      state: '自检',
      maxDepth: 0,
      setup: () => mountAttached(AuditHost, { props: { variant: 'broken' } }),
    });
    expect(report.problems.map((p) => `${p.kind} ${p.path}`)).toEqual([expect.stringMatching(/^no-effect .*「坏了」$/)]);
  });

  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document），结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  async function run(index: number): Promise<AuditReport> {
    const [state, prepare, options] = states[index]!;
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({ state, setup: () => setup(prepare), inert, dismiss, ...options });
      reports.set(state, report);
    }
    return report;
  }

  for (const [index, [state, , options]] of states.entries()) {
    it(`${state}：每个按钮点了都有反应，console 安静`, async () => {
      const report = await run(index);
      // 先确认真的点到了东西：一个按钮都没审计到的「通过」什么也说明不了（菜单没打开时就会这样）
      const topLevel = report.paths.filter((p) => !p.includes(' → '));
      expect(topLevel.length, '这个状态一个按钮都没审计到').toBeGreaterThan(0);
      if (options?.scope) {
        expect(topLevel.every((p) => /menu-item/.test(p)), `只应审计菜单里的条目，实际是：\n${topLevel.join('\n')}`).toBe(true);
      }
      expect(formatProblems(report.problems)).toBe('');
    });
  }

  it('审计确实走到了没有桌面壳时最可能静默失效的那几个按钮', async () => {
    const paths: string[] = [];
    for (const index of states.keys()) paths.push(...(await run(index)).paths);
    const labels = paths.join('\n');
    for (const label of [
      '「引入文件夹」', // 侧栏的加号和目录树右键菜单里的那一项，每一条入口都要说到
      '「保存」', '「另存为…」', // 都要用到文件系统
      '「检查更新」', '「设置」', '「GET 请求示例」', '「运行此请求」', '「复制」', '「复制为 cURL」',
      '「新建标签页」', '「标签页设置…」',
      '「环境变量」', '「新建环境」', // 顶栏的入口，以及它打开的页面里的按钮
    ]) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
  });
});
