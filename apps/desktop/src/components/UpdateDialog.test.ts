import { describe, it, expect, beforeEach, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import UpdateDialog from './UpdateDialog.vue';
import { buttonByText, keydown } from '../test/dom';

const updates = vi.hoisted(() => ({
  downloadAndInstallUpdate: vi.fn(),
  onDownloadProgress: vi.fn(),
  setIgnoredVersion: vi.fn(),
  /** 测试里手动推送一次下载进度 */
  __progress: (_chunk: number, _total: number | null): void => {},
}));

vi.mock('../lib/updates', () => updates);

const info = { version: '0.7.0', currentVersion: '0.6.0', notes: '- 新增 A\n- 修复 B' };

function mountDialog() {
  return mount(UpdateDialog, {
    attachTo: document.body,
    props: { info, onClose: () => {}, onOpenPage: () => {} },
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  let callback: ((chunk: number, total: number | null) => void) | undefined;
  updates.onDownloadProgress.mockImplementation(async (cb) => {
    callback = cb;
    return () => { callback = undefined; };
  });
  updates.__progress = (chunk: number, total: number | null) => callback?.(chunk, total);
  // 下载挂起，直到测试决定何时结束
  updates.downloadAndInstallUpdate.mockImplementation(() => new Promise<void>(() => {}));
});

describe('UpdateDialog', () => {
  it('shows both versions and the release notes', () => {
    const wrapper = mountDialog();
    expect(wrapper.find('.modal-title').text()).toBe('HTTP Client Pro v0.7.0 已发布');
    expect(wrapper.find('.modal-text').text()).toBe('当前版本为 v0.6.0，是否立即更新？');
    expect((wrapper.find('#update-notes').element as HTMLTextAreaElement).value).toBe(info.notes);
    wrapper.unmount();
  });

  it('falls back to a placeholder when the release has no notes', () => {
    const wrapper = mount(UpdateDialog, { props: { info: { ...info, notes: null }, onClose: () => {} } });
    expect((wrapper.find('#update-notes').element as HTMLTextAreaElement).value).toBe('（无更新日志）');
    wrapper.unmount();
  });

  it('取消 and Esc both ask to close', async () => {
    const wrapper = mountDialog();
    await buttonByText(wrapper, '取消').trigger('click');
    keydown(document.activeElement ?? document.body, 'Escape');
    expect(wrapper.emitted('close')).toHaveLength(2);
    wrapper.unmount();
  });

  it('忽略此版本 records the ignored version, then closes', async () => {
    const wrapper = mountDialog();
    await buttonByText(wrapper, '忽略此版本').trigger('click');
    expect(updates.setIgnoredVersion).toHaveBeenCalledWith('0.7.0');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('打开下载页 emits open-page and stays open', async () => {
    const wrapper = mountDialog();
    await buttonByText(wrapper, '打开下载页').trigger('click');
    expect(wrapper.emitted('open-page')).toHaveLength(1);
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });

  it('下载进行中：按钮全部禁用、Esc 与点遮罩都不关闭，并显示进度', async () => {
    const wrapper = mountDialog();
    await buttonByText(wrapper, '下载并安装').trigger('click');
    await flushPromises();
    expect(updates.downloadAndInstallUpdate).toHaveBeenCalledTimes(1);

    expect(wrapper.findAll('.modal button').every((b) => b.attributes('disabled') !== undefined)).toBe(true);
    expect(buttonByText(wrapper, '下载中…')).toBeTruthy();

    keydown(document.activeElement ?? document.body, 'Escape');
    const overlay = wrapper.find('.modal-overlay');
    await overlay.trigger('mousedown');
    await overlay.trigger('mouseup');
    expect(wrapper.emitted('close')).toBeUndefined();

    updates.__progress(512 * 1024, 1024 * 1024);
    await flushPromises();
    expect(wrapper.find('.progress-text').text()).toBe('0.5 MB / 1.0 MB（50%）');
    expect(wrapper.find('.progress-fill').attributes('style')).toContain('50%');
    wrapper.unmount();
  });

  it('下载失败：说明失败原因与下一步，按钮恢复可用', async () => {
    updates.downloadAndInstallUpdate.mockRejectedValueOnce(new Error('network unreachable'));
    const wrapper = mountDialog();
    await buttonByText(wrapper, '下载并安装').trigger('click');
    await flushPromises();

    const error = wrapper.find('[role="alert"]');
    expect(error.text()).toContain('下载失败：network unreachable');
    expect(error.text()).toContain('打开下载页');
    expect(wrapper.findAll('.modal button').some((b) => b.attributes('disabled') === undefined)).toBe(true);
    wrapper.unmount();
  });

  it('下载中：被聚焦的按钮变成禁用、浏览器丢出焦点后，焦点拉回对话框里', async () => {
    const wrapper = mountDialog();
    const install = buttonByText(wrapper, '下载并安装').element as HTMLButtonElement;
    install.focus();
    await buttonByText(wrapper, '下载并安装').trigger('click');
    await flushPromises();
    // 浏览器对「被聚焦的元素变成禁用」的处理：丢出焦点并发出 focusout
    install.blur();
    install.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await Promise.resolve();
    expect(wrapper.find('.modal').element.contains(document.activeElement)).toBe(true);
    wrapper.unmount();
  });

  it('下载失败后焦点落在「打开下载页」上：提示里推荐的就是这一步，回车能接着操作', async () => {
    updates.downloadAndInstallUpdate.mockRejectedValueOnce(new Error('network unreachable'));
    const wrapper = mountDialog();
    await buttonByText(wrapper, '下载并安装').trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(buttonByText(wrapper, '打开下载页').element);
    wrapper.unmount();
  });
});
