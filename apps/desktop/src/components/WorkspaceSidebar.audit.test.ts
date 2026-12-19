/**
 * WorkspaceSidebar 运行时审计：目录树（折叠 / 展开 / 嵌套）、四类右键菜单、三个对话框、删除确认
 * 与删除失败提示里的每个按钮点了都有效果，全程 console 安静。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import WorkspaceSidebar from './WorkspaceSidebar.vue';
import { auditButtons, formatProblems, type AuditReport, type AuditSession, type ExpectedOutput } from '../test/audit';
import { mountAttached, settle } from '../test/mount';
import { mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { buttonByText, byText } from '../test/dom';
import { resetVfs, vfs } from '../test/vfs';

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
  localStorage.clear();
  const { wrapper, capture, pinia } = mountAttached(WorkspaceSidebar);
  // 对话框宿主挂在被测组件之后：几个对话框叠着时，后挂的在上面（与 App.vue 里的顺序一致）
  await mountDialogHost();
  // 挂载后组件自己去取默认工作区，等它落定再进入要审计的状态
  await settle();
  await prepare(pinia, wrapper);
  await settle();
  return { wrapper, capture, probes: { fs: () => vfs.calls } };
}

/** 根目录下：两个文件 + 一个子目录（里面还有一个文件） */
function seedWorkspace(): void {
  vfs.files.set('/ws/a.http', '### a');
  vfs.files.set('/ws/notes.md', '# notes');
  vfs.dirs.add('/ws/auth');
  vfs.files.set('/ws/auth/login.http', '### login');
}

const row = (wrapper: VueWrapper<any>, name: string) => byText(wrapper, '[role="treeitem"]', name);
const rightClick = (wrapper: VueWrapper<any>, name: string) =>
  row(wrapper, name).trigger('contextmenu', { clientX: 120, clientY: 140 });

/** 刚打开应用：只有默认工作区根目录，折叠着 */
const collapsed: Prepare = () => {};

/** 根目录展开 */
const expanded: Prepare = async (_pinia, wrapper) => {
  seedWorkspace();
  await row(wrapper, 'Default').trigger('click');
};

/** 根目录展开，里面的子目录也展开 */
const nested: Prepare = async (pinia, wrapper) => {
  await expanded(pinia, wrapper);
  await row(wrapper, 'auth').trigger('click');
};

/** 右键一个文件 */
const fileMenu: Prepare = async (pinia, wrapper) => {
  await expanded(pinia, wrapper);
  await rightClick(wrapper, 'a.http');
};

/** 右键一个目录 */
const dirMenu: Prepare = async (pinia, wrapper) => {
  await expanded(pinia, wrapper);
  await rightClick(wrapper, 'auth');
};

/** 右键根目录 */
const rootMenu: Prepare = async (_pinia, wrapper) => {
  await wrapper.find('.root-node').trigger('contextmenu', { clientX: 120, clientY: 80 });
};

/** 右键目录树的空白区域 */
const blankMenu: Prepare = async (pinia, wrapper) => {
  await expanded(pinia, wrapper);
  await wrapper.find('.tree-container').trigger('contextmenu', { clientX: 60, clientY: 400 });
};

/** 打开对话框并填好名称（名称为空时「创建」是禁用的，要在单独的状态里验证） */
async function fillDialog(wrapper: VueWrapper<any>, menuItem: string, input: string, value: string) {
  await buttonByText(wrapper, menuItem).trigger('click');
  await wrapper.find(input).setValue(value);
}

const newFileDialog: Prepare = async (pinia, wrapper) => {
  await fileMenu(pinia, wrapper);
  await fillDialog(wrapper, '新建文件', '#new-file-name', 'login');
};

const newDirDialog: Prepare = async (pinia, wrapper) => {
  await fileMenu(pinia, wrapper);
  await fillDialog(wrapper, '新建文件夹', '#new-dir-name', 'orders');
};

const renameDialog: Prepare = async (pinia, wrapper) => {
  await fileMenu(pinia, wrapper);
  await fillDialog(wrapper, '重命名', '#rename-name', 'renamed');
};

/** 文件没有读取权限：点文件会弹「无法打开文件」 */
const unreadableFile: Prepare = async (pinia, wrapper) => {
  await expanded(pinia, wrapper);
  vfs.failRead = true;
};

/** 系统的文件夹选择框打不开：点「引入文件夹」必须弹「引入文件夹失败」，不能只打一条控制台 */
const pickerFailure: Prepare = () => {
  vfs.failPick = true;
};

/** 打不开文件属于失败路径：提示用户之外留一条 console.error 给排查用，这是唯一允许出现的地方 */
const READ_FAILURE_OUTPUT: ExpectedOutput[] = [
  { pattern: /^Failed to read file: permission denied/, reason: '文件读取失败：用户会看到「无法打开文件」的提示，控制台留一条给排查用' },
];

/** 选择框打不开属于失败路径：提示用户之外留一条 console.error 给排查用 */
const PICK_FAILURE_OUTPUT: ExpectedOutput[] = [
  { pattern: /^Failed to import directory:/, reason: '文件夹选择框打不开：用户会看到「引入文件夹失败」的提示，控制台留一条给排查用' },
];

/** 各状态允许出现的 console 输出（失败路径） */
const OUTPUT_OF: Record<string, ExpectedOutput[]> = {
  '文件无法读取': READ_FAILURE_OUTPUT,
  '选择框打不开': PICK_FAILURE_OUTPUT,
};

const states: [string, Prepare][] = [
  ['只有默认根目录', collapsed],
  ['根目录展开', expanded],
  ['子目录也展开', nested],
  ['文件右键菜单', fileMenu],
  ['目录右键菜单', dirMenu],
  ['根目录右键菜单', rootMenu],
  ['空白区域右键菜单', blankMenu],
  ['新建文件对话框（名称已填）', newFileDialog],
  ['新建文件夹对话框（名称已填）', newDirDialog],
  ['重命名对话框（名称已填）', renameDialog],
  ['文件无法读取', unreadableFile],
  ['选择框打不开', pickerFailure],
];

describe('WorkspaceSidebar 审计', () => {
  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document 与文件系统 mock），结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  async function run(state: string, prepare: Prepare): Promise<AuditReport> {
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({
        state,
        setup: () => setup(prepare),
        expectedOutput: OUTPUT_OF[state],
      });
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

  it('选择框打不开时点「引入文件夹」：弹「引入文件夹失败」并说明下一步，对话框关掉后回到原样', async () => {
    const { wrapper } = await setup(pickerFailure);
    await wrapper.find('[aria-label="引入文件夹"]').trigger('click');
    await settle();
    expect(document.querySelector('.modal-title')?.textContent?.trim()).toBe('引入文件夹失败');
    expect(document.querySelector('.modal .field-hint')?.textContent).toContain('重新启动应用');
  });

  it('审计确实走到了菜单项、对话框按钮和目录树的行里', async () => {
    const paths: string[] = [];
    for (const [state, prepare] of states) paths.push(...(await run(state, prepare)).paths);
    const labels = paths.join('\n');
    for (const label of [
      '引入文件夹', '新建文件', '新建文件夹', '重命名', '删除',
      '从工作区移除', '取消', '创建',
      '「a.http」', '「auth」', '「Default」', '「notes.md」',
    ]) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
    // 删除确认是从右键菜单的「删除」点出来的，要沿着路径进去审计到确认框里的「删除」「取消」
    const confirmPaths = paths.filter((p) => p.includes('「删除」 →')).map((p) => p.slice(p.lastIndexOf('→') + 1));
    expect(confirmPaths).toContain(' button.btn「取消」');
    expect(confirmPaths).toContain(' button.btn.btn-danger「删除」');
  });
});
