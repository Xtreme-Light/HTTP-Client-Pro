/**
 * EditorTabBar 运行时审计：各种标签组合、两类右键菜单、两个对话框里的每个按钮点了都有效果。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import EditorTabBar from './EditorTabBar.vue';
import { auditButtons, formatProblems, type AuditReport, type AuditSession } from '../test/audit';
import { mountAttached, settle } from '../test/mount';
import { mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { recordWindowEvents } from '../test/events';
import { resetVfs, vfs } from '../test/vfs';
import { useSettingsStore } from '../stores/settings';
import { useWorkspaceStore } from '../stores/workspace';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

vi.mock('../lib/backend/fs', async () => {
  const { vfs } = await import('../test/vfs');
  return { getFs: () => vfs.fs };
});

afterEach(() => {
  unmountDialogHost();
});

type Prepare = (pinia: Pinia, wrapper: VueWrapper<any>) => Promise<void> | void;

async function setup(prepare: Prepare): Promise<AuditSession> {
  resetVfs();
  const { wrapper, capture, pinia } = mountAttached(EditorTabBar);
  // 对话框宿主挂在被测组件之后：几个对话框叠着时，后挂的在上面（与 App.vue 里的顺序一致）
  await mountDialogHost();
  await prepare(pinia, wrapper);
  await settle();
  // 「另存为…」「标签页设置…」把事情交给 App.vue：它们的效果只有 window 事件
  const appEvents = recordWindowEvents('app:save-as', 'app:open-tab-settings');
  return { wrapper, capture, probes: { fs: () => vfs.calls, appEvents: () => appEvents } };
}

const files: Prepare = async (pinia) => {
  const ws = useWorkspaceStore(pinia);
  vfs.files.set('/ws/a.http', '### a');
  vfs.files.set('/ws/b.http', '### b');
  await ws.openFile('/ws/a.http', 'a.http', '### a');
  await ws.openFile('/ws/b.http', 'b.http', '### b');
};

const exampleAndSettings: Prepare = async (pinia) => {
  const ws = useWorkspaceStore(pinia);
  ws.openExample('get');
  ws.openSettings();
};

const dirtyUntitled: Prepare = async (pinia) => {
  const ws = useWorkspaceStore(pinia);
  ws.addRoot('/ws', 'Default');
  await ws.createUntitledTab();
  ws.updateActiveContent('### 还没保存');
  ws.markDirty();
};

/** 右键某个标签页（第一个标签），打开标签页菜单 */
const tabMenu: Prepare = async (pinia, wrapper) => {
  await files(pinia, wrapper);
  await wrapper.find('.editor-tab').trigger('contextmenu', { clientX: 20, clientY: 10 });
};

/** 右键标签栏空白处，打开标签栏菜单 */
const barMenu: Prepare = async (_pinia, wrapper) => {
  await wrapper.find('.bar-blank').trigger('contextmenu', { clientX: 400, clientY: 10 });
};

/**
 * 所有标签页都有未保存修改、又超出上限时的容量淘汰询问。
 * 走真实流程：上限设为 2，两个标签页都改过，再打开第三个 — store 停下来等用户决定。
 */
const eviction: Prepare = async (pinia, wrapper) => {
  const ws = useWorkspaceStore(pinia);
  useSettingsStore(pinia).maxTabs = 2;
  await dirtyFiles(pinia, wrapper);
  // 这个 Promise 要等弹窗里的决定才会结束，所以不 await
  void ws.openFile('/ws/c.http', 'c.http', '### c');
};

/** 两个文件标签页，都有未保存的修改 */
const dirtyFiles: Prepare = async (pinia, wrapper) => {
  await files(pinia, wrapper);
  const ws = useWorkspaceStore(pinia);
  for (const path of ['/ws/a.http', '/ws/b.http']) {
    const tab = ws.getTab(path);
    if (tab) {
      tab.content += '（改过）';
      tab.isDirty = true;
    }
  }
};

const states: [string, Prepare][] = [
  ['空标签栏', () => {}],
  ['两个文件标签页', files],
  ['只读示例与设置页', exampleAndSettings],
  ['有未保存修改的未命名标签页', dirtyUntitled],
  ['两个未保存的文件标签页', dirtyFiles],
  ['标签页右键菜单', tabMenu],
  ['标签栏空白处右键菜单', barMenu],
  ['容量淘汰询问', eviction],
];

describe('EditorTabBar 审计', () => {
  // 空白区：单击不新建，等双击；键盘激活（click.detail 为 0）才新建 — 由 EditorTabBar.test.ts 单独验证
  const inert = [{ button: /bar-blank/, reason: '标签栏空白区单击什么都不做，双击才新建标签页' }];

  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document 与文件系统 mock），所以结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  async function run(state: string, prepare: Prepare): Promise<AuditReport> {
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({ state, setup: () => setup(prepare), inert });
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

  it('审计确实走到了菜单项和对话框按钮里', async () => {
    const paths: string[] = [];
    for (const [state, prepare] of states) paths.push(...(await run(state, prepare)).paths);
    const labels = paths.join('\n');
    for (const label of [
      '保存', '另存为…', '关闭全部', '关闭其他', '打开所在位置',
      '新建标签页', '标签页设置…', '取消', '不保存', '保存并关闭',
    ]) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
    // 「未保存的更改」对话框是点关闭按钮之后才出现的，必须沿着点击路径进去审计
    const nested = paths.filter((p) => p.includes('→') && p.includes('不保存'));
    expect(nested.length, labels).toBeGreaterThan(0);
  });
});
