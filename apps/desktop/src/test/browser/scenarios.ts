/**
 * 浏览器里的界面场景：对话框、贴着窗口四角弹出的菜单、设置页的各个分区、键盘操作。
 * 每个场景把 App 走到某个状态，再由测试统一跑一遍界面规则（见 App.browser.test.ts 的 check）。
 */
import { expect } from 'vitest';
import type { BrowserPage } from 'vitest/browser';
import { showAlert, showConfirm, showPrompt } from '../../composables/useDialogs';
import { settle, waitFor } from '../mount';
import { vfs } from '../vfs';
import { openFile, runRequest, type AppHandle, type MountOptions } from './app';
import { bridge } from './bridge';
import { click, clickElement, doubleClick, focusAndPress, press, q, rightClick, type } from './interact';

export interface Scenario {
  name: string;
  mount?: MountOptions;
  /** 走到这个场景对应的界面状态 */
  run?: (page: BrowserPage, app: AppHandle) => Promise<void> | void;
  /** 界面规则之外还要确认的事 */
  verify?: (page: BrowserPage, app: AppHandle) => Promise<void> | void;
  /**
   * 打开这个弹层的触发元素（选择器）。给出后测试会接着确认焦点规则：
   * 弹层开着时焦点在弹层里，按 Esc 关掉之后焦点回到它（见 expectFocusReturns）。
   */
  trigger?: string;
}

/* ---------------- 小工具 ---------------- */

const FILE_A = '### 登录\nGET http://a.local/login\n';
const FILE_B = '### 列表\nGET http://a.local/users\n';

/** 打开一个文件，并把它改成「有未保存的修改」 */
async function openDirtyFile(app: AppHandle, path: string, content: string, expandRoot = false): Promise<void> {
  await openFile(app, path, content, expandRoot);
  app.workspace.updateActiveContent(`${content}# 改过\n`);
  app.workspace.markDirty();
  await settle();
}

/** 按文字找右键菜单里的条目 */
function menuItem(text: string): HTMLElement {
  const el = [...document.querySelectorAll<HTMLElement>('.menu .menu-item')].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`右键菜单里没有「${text}」`);
  return el;
}

/** 在某个坐标右键：菜单的定位只看事件坐标，不要求这一点真的落在元素上 */
function contextMenuAt(selector: string, x: number, y: number): void {
  q(selector).dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }),
  );
}

/** 展开默认工作区，并在文件 a.http 上打开右键菜单 */
async function fileMenu(app: AppHandle): Promise<void> {
  await openFile(app);
  await rightClick('[role="treeitem"][title$="a.http"]');
  await settle();
}

const hasMenu = (): boolean => document.querySelector('.menu') !== null;
const hasModal = (): boolean => document.querySelector('.modal-overlay') !== null;

/**
 * 弹层的焦点规则：开着的时候焦点在弹层里（Tab 出不去、回车作用在弹层里）；
 * 按 Esc 关掉之后焦点回到触发元素，键盘操作能从原地继续。
 */
export async function expectFocusReturns(trigger: string): Promise<void> {
  const layer = document.querySelector('.modal') ?? document.querySelector('.menu');
  expect(layer, '没有打开中的对话框或菜单').not.toBeNull();
  expect(layer!.contains(document.activeElement), '弹层开着，但焦点不在弹层里').toBe(true);
  await press('{Escape}');
  await settle();
  expect(hasModal() || hasMenu(), '按 Esc 没有关闭弹层').toBe(false);
  expect(document.activeElement, '关闭弹层后焦点没有回到触发元素').toBe(q(trigger));
}

/* ---------------- 对话框 ---------------- */

/** 右键菜单点在文件 a.http 那一行上：菜单项打开的对话框结束后，焦点回到这一行 */
const FILE_ROW = '[role="treeitem"][title$="a.http"]';

export const dialogScenarios: Scenario[] = [
  {
    name: '未保存的更改',
    trigger: '.editor-tab.active .tab-close',
    run: async (_page, app) => {
      await openDirtyFile(app, '/ws/a.http', FILE_A, true);
      await click('.editor-tab.active .tab-close');
    },
  },
  {
    name: '标签页数量已达上限',
    trigger: '.bar-blank',
    run: async (_page, app) => {
      app.settings.maxTabs = 2;
      // 两个标签页都有未保存的修改：没有能直接关掉腾位置的，只能问
      await openDirtyFile(app, '/ws/a.http', FILE_A);
      await openDirtyFile(app, '/ws/b.http', FILE_B);
      // 双击标签栏空白处新建标签页，会先问怎么腾位置
      await doubleClick('.bar-blank');
    },
  },
  {
    name: '新建文件',
    trigger: FILE_ROW,
    run: async (_page, app) => {
      await fileMenu(app);
      await clickElement(menuItem('新建文件'));
    },
  },
  {
    name: '新建文件夹',
    trigger: FILE_ROW,
    run: async (_page, app) => {
      await fileMenu(app);
      await clickElement(menuItem('新建文件夹'));
    },
  },
  {
    name: '重命名',
    trigger: FILE_ROW,
    run: async (_page, app) => {
      await fileMenu(app);
      await clickElement(menuItem('重命名'));
    },
  },
  {
    name: '删除确认',
    trigger: FILE_ROW,
    run: async (_page, app) => {
      await fileMenu(app);
      await clickElement(menuItem('删除'));
    },
  },
  {
    name: '修改运行配置',
    trigger: '[aria-label="修改运行配置"]',
    run: async (_page, app) => {
      await openFile(app);
      runRequest(app);
      await settle();
      await click('[aria-label="修改运行配置"]');
    },
  },
  {
    name: '请求信息',
    trigger: '[aria-label="查看请求信息"]',
    run: async (_page, app) => {
      await openFile(app);
      runRequest(app);
      await settle();
      await click('[aria-label="查看请求信息"]');
    },
  },
  {
    name: '并行请求询问',
    // 现实里是同一个请求还在执行时又按了一次「执行该请求」；这里直接从那个按钮上触发询问
    trigger: '[aria-label="执行该请求"]',
    run: async (_page, app) => {
      await openFile(app);
      runRequest(app);
      await settle();
      q('[aria-label="执行该请求"]').focus();
      bridge.parallelHandler?.({ message: '「登录」仍在执行中，是否并行发送？', resolve: () => {} });
    },
  },
  {
    name: '清空请求记录确认',
    trigger: '.clear-btn',
    run: async (_page, app) => {
      await openFile(app);
      runRequest(app);
      await settle();
      await click('.clear-btn');
    },
  },
  {
    name: '更新弹窗',
    trigger: '[aria-label="检查更新"]',
    run: async () => {
      await click('[aria-label="检查更新"]');
    },
  },
  {
    name: '更新弹窗：下载中',
    // 下载进行中不许关掉：只要求焦点还在对话框里，Esc 无效
    verify: async () => {
      await press('{Escape}');
      await settle();
      expect(hasModal()).toBe(true);
      // 四个按钮都禁用了，焦点留在对话框自身上，不会掉到后面的页面上
      expect(q('.modal').contains(document.activeElement), '下载中焦点掉出了对话框').toBe(true);
    },
    run: async () => {
      await click('[aria-label="检查更新"]');
      await settle();
      await click('.modal .btn-primary');
      await settle();
      bridge.onDownloadProgress?.(4 * 1024 * 1024, 10 * 1024 * 1024);
    },
  },
  {
    name: '更新弹窗：下载失败',
    trigger: '[aria-label="检查更新"]',
    run: async () => {
      bridge.install = () => Promise.reject(new Error('network unreachable'));
      await click('[aria-label="检查更新"]');
      await settle();
      await click('.modal .btn-primary');
      // 等下载失败的 Promise 结算、界面把焦点交给「打开下载页」
      await waitFor(() => document.activeElement?.textContent?.trim() === '打开下载页');
    },
    verify: () => {
      // 提示里推荐的那一步正好拿着焦点，回车就能继续
      expect(document.activeElement?.textContent?.trim()).toBe('打开下载页');
    },
  },
  {
    name: '应用提示',
    trigger: '[aria-label="设置"]',
    run: async () => {
      q('[aria-label="设置"]').focus();
      void showAlert('有 2 个文件还没保存。', { title: '注意', hint: '关闭应用前请先保存，否则修改会丢失。' });
    },
  },
  {
    name: '应用确认',
    trigger: '[aria-label="设置"]',
    run: async () => {
      q('[aria-label="设置"]').focus();
      void showConfirm('确定要离开吗？');
    },
  },
  {
    name: '应用危险确认',
    trigger: '[aria-label="设置"]',
    run: async () => {
      q('[aria-label="设置"]').focus();
      void showConfirm('将删除该文件，删除后无法恢复。', { title: '确认删除文件', confirmText: '删除', danger: true });
    },
  },
  {
    name: '应用输入框',
    trigger: '[aria-label="设置"]',
    run: async () => {
      q('[aria-label="设置"]').focus();
      void showPrompt('输入新的文件名：', { defaultValue: 'a.http' });
    },
  },
];

/* ---------------- 菜单贴着窗口四角 ---------------- */

export const corners: [string, (w: number, h: number) => [number, number]][] = [
  ['右上角', (w) => [w - 1, 1]],
  ['右下角', (w, h) => [w - 1, h - 1]],
  ['左下角', (_w, h) => [1, h - 1]],
  ['左上角', () => [1, 1]],
];

/** 能用鼠标坐标打开的菜单，以及接受右键的元素 */
export const cornerMenus: [string, string][] = [
  ['标签栏空白处菜单', '.bar-blank'],
  ['标签页右键菜单', '.editor-tab'],
  ['目录树空白处菜单', '.tree-container'],
  ['目录树条目右键菜单', '[role="treeitem"][title$="a.http"]'],
];

/** 在窗口的某个角落右键弹出菜单：菜单必须完整落在窗口里 */
export function cornerMenuScenario(corner: (typeof corners)[number], menu: (typeof cornerMenus)[number], width: number, height: number): Scenario {
  const [x, y] = corner[1](width, height);
  return {
    name: `${menu[0]}贴着${corner[0]}弹出`,
    mount: { width, height },
    run: async (_page, app) => {
      await openFile(app);
      contextMenuAt(menu[1], x, y);
    },
    verify: () => {
      expect(hasMenu()).toBe(true);
    },
  };
}

/** 用真实鼠标在请求行上右键：编辑器自己的右键菜单（复制 / 复制为 cURL） */
export const editorMenuScenario: Scenario = {
  name: '编辑器里的右键菜单',
  mount: { width: 800, height: 600 },
  run: async (_page, app) => {
    await openFile(app);
    await rightClick('.cm-line:nth-child(2)');
  },
  verify: () => {
    expect(hasMenu()).toBe(true);
    expect(document.querySelector('.menu')?.textContent).toContain('复制为 cURL');
  },
};

/* ---------------- 设置页 ---------------- */

const sections = ['外观', '编辑器', '标签页', '快捷键', '关于我们'];

export const settingsScenarios: Scenario[] = sections.map((section, index) => ({
  name: `设置 · ${section}`,
  run: async (_page, app) => {
    app.workspace.openSettings();
    await settle();
    if (index > 0) {
      await click(`.settings-menu-item:nth-child(${index + 1})`);
    }
  },
}));

/* ---------------- 环境变量页 ---------------- */

/** 顶栏的「环境变量」按钮打开环境变量页（像用户一样点，而不是直接调 store） */
async function openEnvironmentPage(): Promise<void> {
  await click('[aria-label="环境变量"]');
  await settle();
}

export const environmentScenarios: Scenario[] = [
  {
    name: '环境变量 · 空环境',
    run: openEnvironmentPage,
  },
  {
    // 长名称、长值（URL、很长的 token）最容易把两列挤坏；添加行的名称框里还有没提交的内容
    name: '环境变量 · 有变量（长名称和长值）',
    run: async (_page, app) => {
      await openEnvironmentPage();
      app.environment.setVar('host', 'https://api.example.com/v1/some/rather/long/path/that/does/not/fit?query=abcdefghijklmnopqrstuvwxyz');
      app.environment.setVar('x'.repeat(80), '一个很长的变量名');
      app.environment.setVar('token', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N0w5N_XgL0n3I9PlFUP0THsR8U');
      app.environment.setVar('说明', '值里也可以有中文和空格 ');
      await settle();
      await type('[aria-label="新变量的名称"]', 'draft');
    },
  },
  {
    // 名称重复：添加行下面多出一行错误说明
    name: '环境变量 · 新变量的名称重复',
    run: async (_page, app) => {
      await openEnvironmentPage();
      app.environment.setVar('token', 't');
      await settle();
      await type('[aria-label="新变量的名称"]', 'token');
    },
  },
  {
    // 变量比可视区还多：添加条钉在面板底部，从它下面滚过去的行不算重叠、也不算点不到
    name: '环境变量 · 变量很多（添加条钉在底部）',
    run: async (_page, app) => {
      await openEnvironmentPage();
      for (const name of ['host', 'token', 'user', 'password', 'base-path', 'timeout', 'retry', 'proxy']) {
        app.environment.setVar(name, `value-${name}`);
      }
      await settle();
    },
    verify: async () => {
      // 「钉住、并且真有行被它盖住」只在默认字号的最小窗口（800×600）下成立；别的尺寸下装得下，没什么可确认的
      if (window.innerWidth !== 800 || getComputedStyle(document.documentElement).fontSize !== '13px') return;
      expect(getComputedStyle(q('.var-add-bar')).position).toBe('sticky');
      expect(q('.env-content').scrollHeight).toBeGreaterThan(q('.env-content').clientHeight);
    },
  },
  {
    // 环境多、名字长：页签换行，不能出现横向滚动或被裁掉
    name: '环境变量 · 环境很多且名字很长',
    run: async (_page, app) => {
      await openEnvironmentPage();
      for (const name of ['production', 'staging-eu-central-1', 'local-development-with-a-very-long-name', 'docker-compose', 'kubernetes-cluster', 'edge']) {
        app.environment.addEnv(name);
      }
      await settle();
    },
  },
  {
    name: '环境变量 · 没有环境',
    run: async (_page, app) => {
      app.environment.removeEnv('dev');
      app.environment.removeEnv('staging');
      await openEnvironmentPage();
    },
  },
  {
    name: '环境变量 · 新建环境对话框',
    trigger: '[aria-label="新建环境"]',
    run: async () => {
      await openEnvironmentPage();
      await click('[aria-label="新建环境"]');
    },
  },
  {
    name: '环境变量 · 删除环境确认',
    trigger: '[aria-label="删除环境 dev"]',
    run: async () => {
      await openEnvironmentPage();
      await click('[aria-label="删除环境 dev"]');
    },
  },
];

/* ---------------- 键盘 ---------------- */

/** 一串停靠点里是否按顺序出现过这些（中间允许夹着别的） */
function inOrder(stops: string[], wanted: string[]): boolean {
  let i = 0;
  for (const stop of stops) {
    if (stop === wanted[i]) i++;
  }
  return i === wanted.length;
}

const stopName = (): string =>
  document.activeElement?.getAttribute('aria-label') ??
  (document.activeElement?.closest('[role="treeitem"]') ?? document.activeElement)?.textContent?.trim().slice(0, 16) ??
  '';

/**
 * 键盘场景的分工：run 负责把弹层打开（测试会趁它开着跑界面规则），
 * verify 负责确认焦点在哪、Esc 之后回到哪里。
 */
export const keyboardScenarios: Scenario[] = [
  {
    name: '只用 Tab 就能走到标题栏按钮、侧栏按钮、目录树的行和标签页',
    mount: { width: 1200, height: 800 },
    run: async (_page, app) => {
      await openFile(app);
      q('.workspace-toggle').focus();
    },
    verify: async () => {
      const stops: string[] = [];
      for (let i = 0; i < 12; i++) {
        await press('{Tab}');
        stops.push(stopName());
      }
      expect(
        inOrder(stops, ['检查更新', '请求示例', '环境变量', '设置', '引入文件夹', 'Default', 'a.http', 'a.http']),
        `Tab 的停靠点依次是：${JSON.stringify(stops)}`,
      ).toBe(true);
    },
  },
  {
    name: '键盘在标签页上打开右键菜单',
    mount: { tabPosition: 'left', width: 800, height: 600 },
    run: async (_page, app) => {
      await openFile(app, '/ws/a.http', FILE_A);
      await openFile(app, '/ws/b.http', FILE_B, false);
      q('.editor-tab:nth-child(2) .tab-select').focus();
      await press('{Shift>}{F10}{/Shift}');
    },
    verify: async () => {
      const tab = q('.editor-tab:nth-child(2) .tab-select');
      expect(hasMenu()).toBe(true);
      // 菜单打开时焦点移进去，方向键能走
      expect(q('.menu').contains(document.activeElement)).toBe(true);
      await press('{ArrowDown}');
      expect(q('.menu').contains(document.activeElement)).toBe(true);
      // Esc 关闭，焦点回到刚才那个标签页
      await press('{Escape}');
      await settle();
      expect(hasMenu()).toBe(false);
      expect(document.activeElement).toBe(tab);
    },
  },
  {
    name: '键盘在目录树的一行上打开右键菜单',
    run: async (_page, app) => {
      await openFile(app);
      q('[role="treeitem"][title$="a.http"]').focus();
      await press('{Shift>}{F10}{/Shift}');
    },
    verify: async () => {
      const row = q('[role="treeitem"][title$="a.http"]');
      expect(hasMenu()).toBe(true);
      await press('{Escape}');
      await settle();
      expect(hasMenu()).toBe(false);
      expect(document.activeElement).toBe(row);
    },
  },
  {
    name: '在「修改运行配置」按钮上按 Enter 打开对话框',
    run: async (_page, app) => {
      await openFile(app);
      runRequest(app);
      await settle();
      q('[aria-label="修改运行配置"]').focus();
      await press('{Enter}');
    },
    verify: async () => {
      const trigger = q('[aria-label="修改运行配置"]');
      const modal = q('.modal');
      expect(hasModal()).toBe(true);
      // 焦点在对话框里，Tab 再多次也出不去
      expect(modal.contains(document.activeElement)).toBe(true);
      for (let i = 0; i < 12; i++) {
        await press('{Tab}');
        expect(modal.contains(document.activeElement), `Tab 了 ${i + 1} 次后焦点跑出了对话框`).toBe(true);
      }
      await press('{Escape}');
      await settle();
      expect(hasModal()).toBe(false);
      expect(document.activeElement).toBe(trigger);
    },
  },
  {
    name: '在「检查更新」按钮上按 Enter 打开应用对话框',
    run: async () => {
      q('[aria-label="检查更新"]').focus();
      await press('{Enter}');
    },
    verify: async () => {
      const trigger = q('[aria-label="检查更新"]');
      expect(hasModal()).toBe(true);
      expect(q('.modal').contains(document.activeElement)).toBe(true);
      await press('{Escape}');
      await settle();
      expect(hasModal()).toBe(false);
      expect(document.activeElement).toBe(trigger);
    },
  },
  {
    name: '在「请求示例」按钮上按 Enter 打开菜单',
    run: async () => {
      q('[aria-label="请求示例"]').focus();
      await press('{Enter}');
    },
    verify: async () => {
      const trigger = q('[aria-label="请求示例"]');
      expect(hasMenu()).toBe(true);
      await press('{ArrowDown}');
      expect(document.activeElement?.textContent?.trim()).toBe('POST 请求示例');
      await press('{Escape}');
      await settle();
      expect(hasMenu()).toBe(false);
      expect(document.activeElement).toBe(trigger);
    },
  },
  {
    name: '新建文件对话框：输入名字后按 Enter 等于点「创建」，文件真的建出来了',
    run: async (_page, app) => {
      await fileMenu(app);
      await clickElement(menuItem('新建文件'));
    },
    verify: async () => {
      await type('#new-file-name', 'orders');
      await press('{Enter}');
      await settle();
      expect(hasModal()).toBe(false);
      expect(vfs.files.has('/ws/orders.http')).toBe(true);
      // 新文件出现在目录树里
      expect(document.querySelector('[role="treeitem"][title$="orders.http"]')).not.toBeNull();
    },
  },
  {
    // 不是弹层：打开后焦点留在按钮上，这里不走「Esc 关闭后焦点归还」那套，自己确认
    name: '键盘：在「环境变量」按钮上按 Enter 打开环境变量页，页签上的方向键切换环境，Tab 走得到页里的按钮',
    run: async () => {
      await focusAndPress('[aria-label="环境变量"]', '{Enter}');
      await settle();
    },
    verify: async (_page, app) => {
      expect(app.workspace.isEnvironmentActive).toBe(true);
      expect(document.activeElement).toBe(q('[aria-label="环境变量"]'));

      // 一组页签里只有一个停靠点：→ 切到下一个环境，焦点跟着走
      await focusAndPress('.env-tab[aria-selected="true"]', '{ArrowRight}');
      expect(app.environment.current).toBe('staging');
      expect(document.activeElement).toBe(q('.env-tab:nth-child(2)'));

      // 从页签按 Tab 就到了页里的第一个动作按钮
      await press('{Tab}');
      expect(document.activeElement?.getAttribute('aria-label')).toBe('新建环境');
    },
  },
  {
    name: '双击标签栏空白处新建标签页',
    run: async (_page, app) => {
      await openFile(app);
    },
    verify: async (_page, app) => {
      const before = app.workspace.tabs.length;
      await doubleClick('.bar-blank');
      await settle();
      expect(app.workspace.tabs.length).toBe(before + 1);
    },
  },
];
