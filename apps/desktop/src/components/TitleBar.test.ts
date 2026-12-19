/**
 * TitleBar 的窗口控制：最大化状态要跟着真实的窗口走，而不是只在点了按钮时才更新。
 * （双击标题栏、拖到屏幕边缘贴边、Win + 方向键都不经过按钮。）
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import TitleBar from './TitleBar.vue';
import { mountAttached, unmountAll } from '../test/mount';

const tauri = vi.hoisted(() => ({
  minimize: vi.fn(async () => {}),
  toggleMaximize: vi.fn(async () => {}),
  isMaximized: vi.fn(async () => false),
  close: vi.fn(async () => {}),
  /** 当前登记着的「窗口尺寸变化」回调；测试里手动触发它来模拟外部改变窗口 */
  resizeHandler: null as null | (() => void),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    ...tauri,
    onResized: async (handler: () => void) => {
      tauri.resizeHandler = handler;
      return () => {
        tauri.resizeHandler = null;
      };
    },
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  unmountAll();
  tauri.isMaximized.mockResolvedValue(false);
});

/** 桌面端模式（有 __TAURI_INTERNALS__）：显示窗口控制按钮 */
async function mountDesktop() {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  const session = mountAttached(TitleBar);
  await flushPromises();
  return session;
}

const maximizeButton = (wrapper: ReturnType<typeof mountAttached>['wrapper']) =>
  wrapper.find('[aria-label="最大化"], [aria-label="还原"]');

describe('TitleBar 窗口控制', () => {
  it('挂载后按窗口的真实状态显示「最大化」或「还原」', async () => {
    tauri.isMaximized.mockResolvedValue(true);
    const { wrapper } = await mountDesktop();
    expect(maximizeButton(wrapper).attributes('aria-label')).toBe('还原');
    tauri.isMaximized.mockResolvedValue(false);
  });

  it('窗口被外部最大化 / 还原后（双击标题栏、贴边、Win + 方向键），按钮跟着变成相反的动作', async () => {
    const { wrapper } = await mountDesktop();
    expect(maximizeButton(wrapper).attributes('aria-label')).toBe('最大化');

    tauri.isMaximized.mockResolvedValue(true);
    tauri.resizeHandler?.();
    await flushPromises();
    expect(maximizeButton(wrapper).attributes('aria-label')).toBe('还原');
    expect(maximizeButton(wrapper).attributes('title')).toBe('还原');
  });

  it('点「最大化」按钮后立即刷新状态，不用等窗口事件', async () => {
    const { wrapper } = await mountDesktop();
    tauri.isMaximized.mockResolvedValue(true);
    await maximizeButton(wrapper).trigger('click');
    await flushPromises();
    expect(tauri.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(maximizeButton(wrapper).attributes('aria-label')).toBe('还原');
  });

  it('拖动窗口时 resize 事件连着来：不堆一串查询，也不会丢掉最后的状态', async () => {
    const { wrapper } = await mountDesktop();
    tauri.isMaximized.mockClear();
    // 第一问先挂着，模拟一次还没返回的查询
    let answerFirst!: (value: boolean) => void;
    tauri.isMaximized.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answerFirst = resolve; }));
    tauri.isMaximized.mockResolvedValue(true);

    tauri.resizeHandler?.();
    tauri.resizeHandler?.();
    tauri.resizeHandler?.();
    // 连着三次事件只发出一个查询
    expect(tauri.isMaximized).toHaveBeenCalledTimes(1);

    answerFirst(false);
    await flushPromises();
    // 补的那一问读到了最新状态
    expect(maximizeButton(wrapper).attributes('aria-label')).toBe('还原');
    expect(tauri.isMaximized).toHaveBeenCalledTimes(2);
  });

  it('卸载时撤掉窗口尺寸监听', async () => {
    const { wrapper } = await mountDesktop();
    expect(tauri.resizeHandler).toBeTypeOf('function');
    wrapper.unmount();
    expect(tauri.resizeHandler).toBeNull();
  });

  it('普通浏览器里没有窗口控制按钮，也不去登记窗口监听', async () => {
    mountAttached(TitleBar);
    await flushPromises();
    expect(tauri.resizeHandler).toBeNull();
  });
});

describe('TitleBar「环境变量」按钮', () => {
  /** 普通浏览器模式（没有窗口控制按钮），只看这个按钮自己 */
  function mountBar(props: Record<string, unknown> = {}) {
    return mountAttached(TitleBar, { props });
  }

  it('点击时通知上层打开环境变量页', async () => {
    const { wrapper } = mountBar();
    await wrapper.find('[aria-label="环境变量"]').trigger('click');
    expect(wrapper.emitted('open-environment')).toHaveLength(1);
    unmountAll();
  });

  it('悬停提示里带着当前环境；按钮的无障碍名称保持固定', async () => {
    const { wrapper } = mountBar({ currentEnvironment: 'staging' });
    const button = wrapper.find('[aria-label="环境变量"]');
    expect(button.attributes('title')).toBe('环境变量（当前：staging）');
    // 读屏软件念出来的名字不随环境变，快捷键 / 自动化才找得到它
    expect(button.attributes('aria-label')).toBe('环境变量');
    unmountAll();
  });

  it('没有当前环境时提示只写「环境变量」', async () => {
    const { wrapper } = mountBar({ currentEnvironment: null });
    expect(wrapper.find('[aria-label="环境变量"]').attributes('title')).toBe('环境变量');
    unmountAll();
  });
});
