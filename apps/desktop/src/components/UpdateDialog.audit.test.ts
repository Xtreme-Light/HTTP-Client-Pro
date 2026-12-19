/**
 * UpdateDialog 运行时审计：有新版本时四个按钮点了都有效果；下载中、下载失败两个状态下 console 安静。
 */
import { describe, expect, it, vi } from 'vitest';
import UpdateDialog from './UpdateDialog.vue';
import { auditButtons, auditOutputOnly, formatProblems, mockCalls, type AuditSession } from '../test/audit';
import { mountAttached, settle } from '../test/mount';
import { buttonByText } from '../test/dom';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

const updates = vi.hoisted(() => ({
  downloadAndInstallUpdate: vi.fn(),
  onDownloadProgress: vi.fn(),
  setIgnoredVersion: vi.fn(),
}));

vi.mock('../lib/updates', () => updates);

const info = { version: '0.7.0', currentVersion: '0.6.0', notes: '- 新增 A\n- 修复 B' };
const MB = 1024 * 1024;

/** 下载的结局：挂起（一直下载不完），或者失败 */
type Outcome = 'downloading' | 'failed';

async function setup(outcome?: Outcome): Promise<AuditSession> {
  let report: ((chunk: number, total: number | null) => void) | undefined;
  updates.onDownloadProgress.mockImplementation(async (cb) => {
    report = cb;
    return () => {};
  });
  updates.setIgnoredVersion.mockImplementation(() => {});
  updates.downloadAndInstallUpdate.mockImplementation(() =>
    outcome === 'failed' ? Promise.reject(new Error('network unreachable')) : new Promise<void>(() => {}),
  );

  const { wrapper, capture } = mountAttached(UpdateDialog, { props: { info } });
  if (outcome) {
    await buttonByText(wrapper, '下载并安装').trigger('click');
    await settle();
    report?.(4 * MB, 10 * MB);
    await settle();
  }
  return {
    wrapper,
    capture,
    // 「忽略此版本」只记下版本号并关掉对话框，效果在 mock 调用里
    probes: { updates: mockCalls(updates.setIgnoredVersion, updates.downloadAndInstallUpdate) },
  };
}

const labels = ['取消', '忽略此版本', '打开下载页', '下载并安装'];

describe('UpdateDialog 审计', () => {
  it('有新版本：每个按钮点了都有效果，console 安静', async () => {
    const report = await auditButtons({ state: '有新版本', setup: () => setup() });
    expect(formatProblems(report.problems)).toBe('');
    expect(report.paths).toHaveLength(labels.length);
  });

  it('下载中：四个按钮都禁用（不许中途关掉），console 安静', async () => {
    expect(await auditOutputOnly({ state: '下载中', setup: () => setup('downloading') })).toEqual([]);
    const { wrapper } = await setup('downloading');
    for (const label of ['取消', '忽略此版本', '打开下载页', '下载中…']) {
      expect(buttonByText(wrapper, label).attributes('disabled'), label).toBeDefined();
    }
    expect(wrapper.find('[role="progressbar"]').attributes('aria-valuenow')).toBe('40');
  });

  it('下载失败：重新允许操作并说明下一步，console 安静', async () => {
    expect(await auditOutputOnly({ state: '下载失败', setup: () => setup('failed') })).toEqual([]);
    const { wrapper } = await setup('failed');
    for (const label of labels) {
      expect(buttonByText(wrapper, label).attributes('disabled'), label).toBeUndefined();
    }
    const error = wrapper.find('.field-error[role="alert"]').text();
    expect(error).toContain('network unreachable');
    expect(error).toContain('打开下载页');
  });
});
