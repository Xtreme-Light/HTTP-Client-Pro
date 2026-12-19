/**
 * SettingsPane 运行时审计：五个分区、有 / 没有未应用的修改、更新日志的三种加载状态里，
 * 每个按钮点了都有效果，全程 console 安静。
 */
import { describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import SettingsPane from './SettingsPane.vue';
import { useSettingsStore } from '../stores/settings';
import { useWorkspaceStore } from '../stores/workspace';
import { auditButtons, auditOutputOnly, formatProblems, mockCalls, type AuditReport, type AuditSession } from '../test/audit';
import { freshPinia, mountAttached, settle } from '../test/mount';
import { buttonByText } from '../test/dom';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

const updates = vi.hoisted(() => ({ getAppVersion: vi.fn(), fetchChangelog: vi.fn() }));

// 只有版本号和更新日志会走 Tauri / 网络，换成 mock；其余保持真实实现
vi.mock('../lib/updates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/updates')>()),
  ...updates,
}));

type Prepare = (pinia: Pinia, wrapper: VueWrapper<any>) => Promise<void> | void;
type Changelog = 'loaded' | 'loading' | 'failed';

const CHANGELOG = [{ tag: 'v0.6.0', name: '脚本 API 对齐', date: '2026-12-01', body: '- 新增 A\n- 修复 B' }];

async function setup(prepare: Prepare, changelog: Changelog = 'loaded'): Promise<AuditSession> {
  localStorage.clear();
  updates.getAppVersion.mockResolvedValue('0.6.0');
  updates.fetchChangelog.mockReset();
  if (changelog === 'loaded') updates.fetchChangelog.mockResolvedValue(CHANGELOG);
  else if (changelog === 'failed') updates.fetchChangelog.mockRejectedValue(new Error('network unreachable'));
  else updates.fetchChangelog.mockImplementation(() => new Promise(() => {}));

  const pinia = freshPinia();
  // 设置页只在「设置」标签页打开时出现，「关闭」「应用并关闭」关的就是这个标签页
  useWorkspaceStore(pinia).openSettings();
  const { wrapper, capture } = mountAttached(SettingsPane, { pinia });
  await prepare(pinia, wrapper);
  await settle();
  // 「刷新」重新拉到的是同一份日志，界面看不出变化，效果只在请求次数里
  return { wrapper, capture, probes: { changelog: mockCalls(updates.fetchChangelog) } };
}

const appearance: Prepare = () => {};

/** 改了一项设置但还没应用 */
const dirty: Prepare = (pinia) => {
  const settings = useSettingsStore(pinia);
  settings.editorLineWrap = !settings.editorLineWrap;
};

const about: Prepare = async (_pinia, wrapper) => {
  await buttonByText(wrapper, '关于我们').trigger('click');
};

const editorSection: Prepare = async (_pinia, wrapper) => {
  await buttonByText(wrapper, '编辑器').trigger('click');
};

const tabsSection: Prepare = async (_pinia, wrapper) => {
  await buttonByText(wrapper, '标签页').trigger('click');
};

const shortcutsSection: Prepare = async (_pinia, wrapper) => {
  await buttonByText(wrapper, '快捷键').trigger('click');
};

describe('SettingsPane 审计', () => {
  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document），结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  const states: [string, Prepare, Changelog?][] = [
    ['外观分区', appearance],
    ['有未应用的修改', dirty],
    ['编辑器分区', editorSection],
    ['标签页分区', tabsSection],
    ['快捷键分区', shortcutsSection],
    ['关于我们：更新日志已加载', about, 'loaded'],
  ];
  async function run(state: string, prepare: Prepare, changelog: Changelog = 'loaded'): Promise<AuditReport> {
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({ state, setup: () => setup(prepare, changelog) });
      reports.set(state, report);
    }
    return report;
  }

  for (const [state, prepare, changelog] of states) {
    it(`${state}：每个按钮点了都有效果，console 安静`, async () => {
      const report = await run(state, prepare, changelog);
      expect(formatProblems(report.problems)).toBe('');
      expect(report.paths.length).toBeGreaterThan(0);
    });
  }

  for (const state of ['loading', 'failed'] as const) {
    const name = state === 'loading' ? '更新日志加载中' : '更新日志加载失败';
    it(`关于我们：${name}：console 安静，「刷新」的禁用状态正确`, async () => {
      expect(await auditOutputOnly({ state: name, setup: () => setup(about, state) })).toEqual([]);
      const { wrapper } = await setup(about, state);
      const refresh = buttonByText(wrapper, state === 'loading' ? '加载中…' : '刷新');
      expect(refresh.attributes('disabled') !== undefined).toBe(state === 'loading');
      if (state === 'failed') {
        expect(wrapper.find('.changelog-empty').text()).toContain('network unreachable');
      }
    });
  }

  it('审计确实走到了五个分区、主题卡片和底部的三个按钮里', async () => {
    const paths: string[] = [];
    for (const [state, prepare, changelog] of states) paths.push(...(await run(state, prepare, changelog)).paths);
    const labels = paths.join('\n');
    for (const label of ['外观', '编辑器', '标签页', '快捷键', '关于我们', '关闭', '应用', '应用并关闭', '刷新']) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
    // 主题卡片是单选项：换主题有效果，点已选中的那张不变
    expect(paths.filter((p) => p.startsWith('button.theme-card')).length).toBeGreaterThanOrEqual(8);
  });
});
