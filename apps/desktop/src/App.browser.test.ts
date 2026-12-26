/**
 * 浏览器里的界面规则（真实 Chrome，有布局引擎）。
 *
 * happy-dom 没有布局，量不了东西；这里把整个 App 挂进真实浏览器，对每个界面状态检查：
 *   元素不重叠、悬浮层完整落在视口里、文字被裁切时有省略号、整页不横向滚动、
 *   点击目标不小于 24×24、可点的元素点得到（中心点没被别的东西挡住）、console 零报错。
 * 另外用真实的鼠标键盘确认：弹层能用 Esc 关闭并把焦点还回去、Tab 走得到该走的地方。
 *
 * 覆盖面：深色 / 浅色 × 1200×800 / 800×600 × 标签栏在上 / 左 / 右；17 个对话框；
 * 4 种右键菜单分别贴着窗口四角弹出；设置页 5 个分区；键盘操作。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
// 注意从 'vitest/browser' 拿 page / userEvent，不要从 '@vitest/browser-playwright' 拿：
// 后者是给 Node 用的入口，被 Vite 预构建后在浏览器里加载会报
// 「__vite__injectQuery 重复声明」，整个测试文件都导入不了。
import { page } from 'vitest/browser';
import { mountApp, openFile, runRequest } from './test/browser/app';
import {
  auditLayout,
  formatLayoutProblems,
  auditLayoutRuns,
  settleLayout,
  staleUiExceptions,
  type LayoutProblem,
} from './test/browser/audit';
import { click, q } from './test/browser/interact';
import {
  cornerMenuScenario,
  cornerMenus,
  corners,
  dialogScenarios,
  environmentScenarios,
  editorMenuScenario,
  expectFocusReturns,
  keyboardScenarios,
  settingsScenarios,
  type Scenario,
} from './test/browser/scenarios';
import { settle, unmountAll } from './test/mount';
import { buildShareHash } from './lib/share';

/* ---------------- 挂整个 App 需要的 mock ----------------
 * 浏览器模式下 vi.mock 必须写在测试文件里：放在单独的 setup 模块里，
 * 工厂不会被执行，被 mock 的模块会变成一个空对象。
 * 这些调用会被提升到本文件所有 import 之前执行。 */

vi.mock('./lib/backend/fs', async () => {
  const { vfs } = await import('./test/vfs');
  return { getFs: () => vfs.fs };
});

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ setZoom: async () => {} }),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    minimize: async () => {},
    toggleMaximize: async () => {},
    isMaximized: async () => false,
    close: async () => {},
    onCloseRequested: async () => () => {},
    destroy: async () => {},
  }),
}));

vi.mock('./composables/useRunCurrent', async () => {
  const { bridge } = await import('./test/browser/bridge');
  return {
    detectAdapter: () => ({}),
    setBackendAdapter: () => {},
    // 场景通过 bridge 触发「是否并行发送」的询问
    setParallelConfirmHandler: (handler: typeof bridge.parallelHandler) => {
      bridge.parallelHandler = handler;
    },
    setSourceFlusher: () => {},
    useRunCurrent: () => ({ run: async () => {}, rerun: async () => {} }),
  };
});

vi.mock('./lib/backend', () => ({ detectAdapter: () => ({}) }));

// 版本号、更新日志、更新检查会走 Tauri / 网络，换成可控的实现
vi.mock('./lib/updates', async (importOriginal) => {
  const { bridge } = await import('./test/browser/bridge');
  return {
    ...(await importOriginal<typeof import('./lib/updates')>()),
    getAppVersion: vi.fn(async () => '0.6.0'),
    fetchChangelog: vi.fn(async () => []),
    checkUpdate: vi.fn(async () => ({ version: '0.7.0', currentVersion: '0.6.0', notes: '- 新增 A\n- 修复 B' })),
    onDownloadProgress: vi.fn(async (cb: NonNullable<typeof bridge.onDownloadProgress>) => {
      bridge.onDownloadProgress = cb;
      return () => {};
    }),
    downloadAndInstallUpdate: vi.fn(() => bridge.install?.() ?? new Promise<void>(() => {})),
    setIgnoredVersion: vi.fn(),
    openReleasePage: vi.fn(async () => {}),
  };
});

afterEach(() => {
  unmountAll();
});

/** 挂上 App、走到某个状态，跑一遍所有规则；返回格式化的问题列表（空串表示没有问题） */
async function check(scenario: Scenario): Promise<string> {
  const app = await mountApp(page, scenario.mount ?? {});
  const problems: LayoutProblem[] = [];
  try {
    await scenario.run?.(page, app);
    await settle();
    await settleLayout();
    problems.push(...auditLayout());
    for (const text of app.output()) problems.push({ kind: 'console', message: text });
    await scenario.verify?.(page, app);
    // 触发元素已知的弹层：关掉之后焦点必须回到它
    if (scenario.trigger) await expectFocusReturns(scenario.trigger);
  } finally {
    unmountAll();
  }
  return formatLayoutProblems(problems);
}

/** 主题与窗口尺寸：几乎所有场景都在这两种主题、两个尺寸下各跑一遍 */
const themes = ['dark', 'light'] as const;
const themeName = (theme: (typeof themes)[number]): string => (theme === 'dark' ? '深色' : '浅色');
const sizes: [string, number, number][] = [
  ['1200×800', 1200, 800],
  ['800×600', 800, 600],
];

/** 主界面的三种内容状态 */
const states: [string, NonNullable<Scenario['run']>][] = [
  ['空白', () => {}],
  ['打开文件', async (_page, app) => {
    await openFile(app);
  }],
  ['执行过请求', async (_page, app) => {
    await openFile(app);
    runRequest(app);
  }],
];

describe('主界面布局', () => {
  const positions = ['top', 'left', 'right'] as const;

  for (const theme of themes) {
    for (const [sizeName, width, height] of sizes) {
      for (const tabPosition of positions) {
        for (const [stateName, run] of states) {
          const name = `${themeName(theme)} · ${sizeName} · 标签栏在${{ top: '上', left: '左', right: '右' }[tabPosition]} · ${stateName}`;
          it(name, async () => {
            expect(await check({ name, mount: { theme, tabPosition, width, height }, run })).toBe('');
          });
        }
      }
    }
  }
});

describe('对话框', () => {
  const sizes: [string, number, number][] = [['1200×800', 1200, 800], ['800×600', 800, 600]];
  for (const scenario of dialogScenarios) {
    for (const [sizeName, width, height] of sizes) {
      it(`${scenario.name}（${sizeName}）`, async () => {
        expect(await check({ ...scenario, mount: { width, height } })).toBe('');
      });
    }
  }
});

describe('环境变量页', () => {
  for (const scenario of environmentScenarios) {
    for (const [sizeName, width, height] of sizes) {
      it(`${scenario.name}（${sizeName}）`, async () => {
        expect(await check({ ...scenario, mount: { width, height } })).toBe('');
      });
    }
  }
});

describe('右键菜单', () => {
  // 800×600 是最小的窗口：菜单贴边弹出时最容易伸出视口
  for (const corner of corners) {
    for (let i = 0; i < 4; i++) {
      const menu = cornerMenus[i]!;
      const scenario = cornerMenuScenario(corner, menu, 800, 600);
      it(scenario.name, async () => {
        expect(await check(scenario)).toBe('');
      });
    }
  }

  it(editorMenuScenario.name, async () => {
    expect(await check(editorMenuScenario)).toBe('');
  });

  it('「请求示例」下拉菜单（800×600）', async () => {
    expect(
      await check({
        name: '请求示例菜单',
        mount: { width: 800, height: 600 },
        run: async () => {
          await click('[aria-label="请求示例"]');
        },
      }),
    ).toBe('');
  });
});

// 字号调到最大（18px，约为默认的 1.38 倍）：随字号缩放的控件（控件高度、带 --font-scale 的字号）
// 最容易撑破写死尺寸的容器，或把旁边的文字挤成省略号
describe('字号放大', () => {
  for (const theme of themes) {
    for (const [sizeName, width, height] of sizes) {
      for (const [stateName, run] of states) {
        it(`${themeName(theme)} · ${sizeName} · 字号 18px · ${stateName}`, async () => {
          expect(await check({ name: '字号 18px', mount: { theme, width, height, fontSize: 18 }, run })).toBe('');
        });
      }
    }
  }
});

describe('字号放大 · 设置页与对话框', () => {
  // 800×600 加最大字号：固定高度的预览卡片、对话框里的代码框最容易在这里装不下
  const large: Partial<NonNullable<Scenario['mount']>> = { width: 800, height: 600, fontSize: 18 };
  for (const scenario of settingsScenarios) {
    it(`${scenario.name}（800×600，字号 18px）`, async () => {
      expect(await check({ ...scenario, mount: large })).toBe('');
    });
  }
  for (const scenario of dialogScenarios) {
    it(`${scenario.name}（800×600，字号 18px）`, async () => {
      expect(await check({ ...scenario, mount: large })).toBe('');
    });
  }
  // 环境变量页：两列表格 + 页签行，字号放大后最容易挤
  for (const scenario of environmentScenarios) {
    it(`${scenario.name}（800×600，字号 18px）`, async () => {
      expect(await check({ ...scenario, mount: large })).toBe('');
    });
  }
});

describe('设置页', () => {
  for (const scenario of settingsScenarios) {
    for (const [sizeName, width, height] of sizes) {
      it(`${scenario.name}（${sizeName}）`, async () => {
        expect(await check({ ...scenario, mount: { width, height } })).toBe('');
      });
    }
  }
});

describe('键盘', () => {
  for (const scenario of keyboardScenarios) {
    it(scenario.name, async () => {
      expect(await check(scenario)).toBe('');
    });
  }
});

describe('规则自检：钉住的条', () => {
  // 钉在滚动区边缘的条（吸顶表头、吸底操作栏）盖住从它下面滚过去的内容是它的本职，规则不报；
  // 但这份容忍有两条边界，这里逐条确认它没有放得太宽
  it('留够了地方时不报；盖住大半滚动区、或者根本不是钉住的，都要报', async () => {
    const app = await mountApp(page, { width: 800, height: 600 });
    try {
      await click('[aria-label="环境变量"]');
      // 变量比可视区多：最后几行在钉住的添加条下面
      for (const name of ['host', 'token', 'user', 'password', 'base-path', 'timeout', 'retry', 'proxy']) {
        app.environment.setVar(name, `value-${name}`);
      }
      await settle();
      await settleLayout();
      const content = q('.env-content');
      expect(content.scrollHeight).toBeGreaterThan(content.clientHeight);
      expect(getComputedStyle(q('.var-add-bar')).position).toBe('sticky');
      expect(formatLayoutProblems(auditLayout())).toBe('');

      // 1) 把条撑成一堵墙（盖住内容区的八成）：不是「钉住的条」了，盖住的内容必须按重叠报出来
      const bar = q('.var-add-bar');
      bar.style.height = '80%';
      await settleLayout();
      expect(formatLayoutProblems(auditLayout())).toMatch(/\[overlap\]/);

      // 2) 高度还原，但它不再钉住，而是一块绝对定位的板子压在内容上：同样要报
      //    （先让滚动区成为它的定位基准，板子才会落在内容区的底边上）
      bar.style.height = '';
      content.style.position = 'relative';
      bar.style.position = 'absolute';
      bar.style.left = '0';
      bar.style.right = '0';
      bar.style.bottom = '0';
      await settleLayout();
      expect(formatLayoutProblems(auditLayout())).toMatch(/\[overlap\]/);

      // 3) 恢复钉住后，用一条 splitpanes 拖拽条盖住第一行的删除按钮
      //    （scrollTop 0 时必然可见）：拖拽条是滚动边界——滚一下或拖一下分栏
      //    就露出来，unreachable 不该报。先验证盖板确实压在中心点上，
      //    防止「什么都没盖住却通过」的空转断言。
      content.style.position = '';
      bar.style.position = '';
      bar.style.left = '';
      bar.style.right = '';
      bar.style.bottom = '';
      await settleLayout();
      const firstDelete = content.querySelector<HTMLElement>('.icon-btn.danger')!;
      const r = firstDelete.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2);
      const cy = Math.round(r.top + r.height / 2);
      const splitter = document.createElement('div');
      splitter.className = 'splitpanes__splitter';
      splitter.style.position = 'absolute';
      splitter.style.left = `${r.left}px`;
      splitter.style.width = `${r.width}px`;
      splitter.style.top = `${Math.round(r.top + r.height / 2 - 4)}px`;
      splitter.style.height = '8px';
      content.appendChild(splitter);
      await settleLayout();
      expect(document.elementFromPoint(cx, cy)).toBe(splitter);
      expect(formatLayoutProblems(auditLayout())).not.toMatch(/\[unreachable\].*删除变量 host/);

      // 4) 换成普通不透明面板盖住同一个按钮：unreachable 必须照报
      splitter.className = 'not-a-splitter';
      await settleLayout();
      expect(document.elementFromPoint(cx, cy)).toBe(splitter);
      expect(formatLayoutProblems(auditLayout())).toMatch(/\[unreachable\].*删除变量 host/);
    } finally {
      unmountAll();
    }
  });
});

describe('例外清单', () => {
  // 依赖上面所有用例跑完（同一个文件里用例按顺序执行，例外只在真的挡住问题时才记为「用过」）
  it('没有过期条目：每条例外都确实挡住过某个界面问题', (ctx) => {
    // 用 -t 只挑着跑几条用例时场景不够，下不了结论
    if (auditLayoutRuns() < 80) ctx.skip();
    expect(
      staleUiExceptions(),
      '这些例外已经挡不住任何问题，问题应该修好了：把它们从 src/test/ui-allowlist.ts（或元素上）删掉',
    ).toEqual([]);
  });
});

describe('请求分享（Web 版）', () => {
  const SOURCE = [
    '# @insecure',
    '### 登录',
    'POST https://api.example.com/login',
    'Content-Type: application/json',
    '',
    '{"user": "a"}',
  ].join('\n');

  it('分享链接落地：开标签页、选中请求块，console 安静', async () => {
    window.location.hash = await buildShareHash(SOURCE, '登录');
    const app = await mountApp(page, { width: 1200, height: 800 });
    try {
      await settle();
      // 标签页按内容派生路径，名字带上请求名
      expect(app.workspace.activeTabPath).toContain('shared-');
      expect(app.workspace.getTab(app.workspace.activeTabPath ?? '')?.name).toBe('分享：登录');
      expect(app.workspace.getTab(app.workspace.activeTabPath ?? '')?.content).toBe(SOURCE);
      // 光标落在「登录」请求行上：手动选块会被光标清理（EditorPane 的约定是
      // currentBlock 跟随光标），当前块索引指向它
      expect(app.request.currentBlockIndex).toBe(0);
      expect(app.output()).toEqual([]);
    } finally {
      window.location.hash = '';
      unmountAll();
    }
  });

  it('损坏的分享链接：弹出说人话的提示，不白屏', async () => {
    window.location.hash = '#s=z!!!broken';
    const app = await mountApp(page);
    try {
      await settle();
      expect(document.querySelector('.modal-title')?.textContent).toContain('分享链接无效');
      expect(document.querySelector('.modal-text')?.textContent).toContain('无法解析');
    } finally {
      window.location.hash = '';
      unmountAll();
    }
  });
});
