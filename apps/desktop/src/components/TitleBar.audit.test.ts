/**
 * TitleBar 运行时审计：每个按钮点了都有效果、console 没有报错。
 * 同时看住一个回归：在普通浏览器里（pnpm dev）挂载 TitleBar 曾经直接抛错、整个应用白屏。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import TitleBar from './TitleBar.vue';
import { auditButtons, formatProblems, mockCalls, type AuditSession } from '../test/audit';
import { mountAttached, unmountAll } from '../test/mount';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

const tauri = vi.hoisted(() => ({
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  isMaximized: vi.fn(async () => false),
  close: vi.fn(),
  onResized: vi.fn(async () => () => {}),
}));

vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => tauri }));

afterEach(() => {
  vi.unstubAllGlobals();
});

/** desktop=false 模拟普通浏览器（没有 __TAURI_INTERNALS__） */
async function setup(desktop: boolean): Promise<AuditSession> {
  vi.stubGlobal('__TAURI_INTERNALS__', desktop ? {} : undefined);
  const { wrapper, capture } = mountAttached(TitleBar);
  return {
    wrapper,
    capture,
    probes: { window: mockCalls(tauri.minimize, tauri.toggleMaximize, tauri.close) },
  };
}

describe('TitleBar 审计', () => {
  it('浏览器模式：能正常挂载（回归：曾经白屏），不显示窗口控制按钮，console 安静', async () => {
    const { wrapper, capture } = mountAttached(TitleBar);
    expect(wrapper.find('.titlebar').exists()).toBe(true);
    expect(wrapper.findAll('.window-btn')).toHaveLength(0);
    expect(capture.records).toEqual([]);
    unmountAll();
  });

  it('桌面端模式：显示最小化 / 最大化 / 关闭', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const { wrapper, capture } = mountAttached(TitleBar);
    expect(wrapper.findAll('.window-btn')).toHaveLength(3);
    expect(capture.records).toEqual([]);
    unmountAll();
  });

  const states: [string, boolean][] = [
    ['浏览器模式', false],
    ['桌面端模式', true],
  ];

  for (const [state, desktop] of states) {
    it(`${state}：每个按钮点了都有效果，console 安静`, async () => {
      const report = await auditButtons({ state, setup: () => setup(desktop) });
      expect(formatProblems(report.problems)).toBe('');
      // 顶层按钮：工作区开关、检查更新、请求示例、环境变量、设置（+ 桌面端的三个窗口按钮）
      expect(report.paths.filter((p) => !p.includes('→')).length).toBe(desktop ? 8 : 5);
      // 「请求示例」点开的菜单里有 4 个条目，逐个审计到了
      expect(report.paths.filter((p) => p.includes('→'))).toHaveLength(4);
      expect(report.skipped).toEqual([]);
    });
  }
});
