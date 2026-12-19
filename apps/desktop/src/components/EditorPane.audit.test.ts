/**
 * EditorPane 运行时审计：行内运行按钮、右键菜单的「复制 / 复制为 cURL」点了都有效果，console 安静。
 * happy-dom 没有布局，右键定位不到文档位置，所以菜单用组件自己的 openCtxMenu 打开。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VueWrapper } from '@vue/test-utils';
import EditorPane from './EditorPane.vue';
import { useRequestStore } from '../stores/request';
import {
  auditButtons,
  DISMISS_BUTTONS,
  formatProblems,
  mockCalls,
  onlyButtonOfDialog,
  type AuditSession,
} from '../test/audit';
import { freshPinia, mountAttached, settle, waitFor } from '../test/mount';
import { stubClipboard } from '../test/clipboard';
import { mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { buttonByText } from '../test/dom';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

/** 执行走 useRunCurrent；这里只观察「触发了哪一次执行」 */
const runMock = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock('../composables/useRunCurrent', () => ({
  setSourceFlusher: vi.fn(),
  useRunCurrent: () => ({ run: runMock.run }),
}));

const SOURCE = '### 登录\nGET http://a.local/login\n\n### 列表\nGET http://a.local/users\n';

type Prepare = (wrapper: VueWrapper<any>) => Promise<void> | void;

/** 在某个请求块上打开右键菜单（blockIndex 是请求块的序号） */
async function openMenu(wrapper: VueWrapper<any>, blockIndex: number): Promise<void> {
  const vm = wrapper.vm as unknown as { openCtxMenu: (anchor: unknown, data: number) => Promise<void> };
  await vm.openCtxMenu({ kind: 'point', x: 120, y: 80 }, blockIndex);
  await settle();
}

const plain: Prepare = () => {};
const firstBlockMenu: Prepare = (wrapper) => openMenu(wrapper, 0);
const secondBlockMenu: Prepare = (wrapper) => openMenu(wrapper, 1);

/** 剪贴板 API 被拒绝、退路也不可用：必须弹提示，不能点了没反应 */
const clipboardDenied: Prepare = async (wrapper) => {
  (navigator.clipboard as unknown as { writeText: ReturnType<typeof vi.fn> }).writeText.mockRejectedValue(
    new Error('NotAllowedError'),
  );
  vi.stubGlobal('execCommand', () => false);
  await openMenu(wrapper, 0);
};

async function setup(prepare: Prepare): Promise<AuditSession> {
  localStorage.clear();
  runMock.run.mockReset();
  const pinia = freshPinia();
  useRequestStore(pinia).setSource(SOURCE);
  await settle();
  const { wrapper, capture } = mountAttached(EditorPane, { pinia });
  const clipboard = stubClipboard();
  await mountDialogHost();
  await prepare(wrapper);
  // 行内运行按钮要等编辑器量完尺寸才画出来
  await waitFor(() => wrapper.findAll('[aria-label="运行此请求"]').length > 0);
  return {
    wrapper,
    capture,
    probes: { run: mockCalls(runMock.run), clipboard: mockCalls(clipboard.writeText) },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  unmountDialogHost();
});

describe('EditorPane 审计', () => {
  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document），结果留给后面的用例复用 */
  const states: [string, Prepare][] = [
    ['两个请求块', plain],
    ['第一个请求块的右键菜单', firstBlockMenu],
    ['第二个请求块的右键菜单', secondBlockMenu],
    ['剪贴板不可用', clipboardDenied],
  ];

  for (const [state, prepare] of states) {
    it(`${state}：每个按钮点了都有效果，console 安静`, async () => {
      const report = await auditButtons({
        state,
        setup: () => setup(prepare),
        // 剪贴板不可用时「复制」弹出的提示框只有「确定」一个按钮：看完关掉就是它的全部作用
        dismiss: [...DISMISS_BUTTONS, { button: /「确定」$/, reason: '提示框只有「确定」一个按钮：看完关掉', when: onlyButtonOfDialog }],
      });
      expect(formatProblems(report.problems)).toBe('');
      expect(report.paths.length).toBeGreaterThan(0);
      expect(report.paths.join('\n')).toContain('「运行此请求」');
    });
  }

  it('复制到剪贴板的确实是那一段请求；剪贴板不可用时弹「复制失败」', async () => {
    const copy = async (prepare: Prepare, item: string): Promise<string[]> => {
      const session = await setup(prepare);
      await buttonByText(session.wrapper, item).trigger('click');
      await settle();
      return vi.mocked(navigator.clipboard.writeText).mock.calls.map((call) => call[0] as string);
    };
    // 「复制」原样截取这个请求块：连 ### 标题行和结尾换行一起
    expect(await copy(firstBlockMenu, '复制')).toEqual(['### 登录\nGET http://a.local/login\n']);
    expect(await copy(secondBlockMenu, '复制')).toEqual(['### 列表\nGET http://a.local/users\n']);
    const [curl] = await copy(firstBlockMenu, '复制为 cURL');
    expect(curl).toContain('curl');
    expect(curl).toContain('http://a.local/login');
    expect(curl).not.toContain('###');

    const session = await setup(clipboardDenied);
    await buttonByText(session.wrapper, '复制').trigger('click');
    await settle();
    // 提示由应用级对话框宿主显示（不在编辑器自己的 DOM 里）
    expect(document.querySelector('.modal-title')?.textContent?.trim()).toBe('复制失败');
    expect(document.querySelector('.modal .modal-text')?.textContent).toContain('手动选中文本复制');
  });
});
