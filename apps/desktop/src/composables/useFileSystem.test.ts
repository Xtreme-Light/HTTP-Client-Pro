/**
 * requireFs / saveWithFeedback：用户触发的操作在「没有桌面壳、没有文件系统」时必须说清楚，
 * 不能悄悄 return。「引入文件夹」的加号曾经在浏览器模式里就是这样静默失效的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import { useWorkspaceStore } from '../stores/workspace';
import { requireFs, saveWithFeedback } from './useFileSystem';
import { resetDialogs } from './useDialogs';
import { mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { freshPinia, settle } from '../test/mount';
import { resetVfs, vfs } from '../test/vfs';

/** desktop=false 模拟浏览器调试模式（pnpm dev）：没有桌面壳，getFs() 返回 null */
const mode = vi.hoisted(() => ({ desktop: true }));

vi.mock('../lib/backend/fs', async () => {
  const { vfs } = await import('../test/vfs');
  return { getFs: () => (mode.desktop ? vfs.fs : null) };
});

beforeEach(async () => {
  resetVfs();
  resetDialogs();
  mode.desktop = false;
  localStorage.clear();
  await mountDialogHost();
});

afterEach(() => {
  mode.desktop = true;
  vi.restoreAllMocks();
  unmountDialogHost();
});

const alertText = (): string => document.querySelector('.modal')?.textContent?.replace(/\s+/g, ' ') ?? '';

describe('requireFs', () => {
  it('浏览器调试模式：返回 null，并弹出「需要桌面应用」说明是哪个功能', async () => {
    expect(requireFs('引入文件夹')).toBeNull();
    await settle();
    expect(document.querySelector('.modal-title')?.textContent?.trim()).toBe('需要桌面应用');
    expect(alertText()).toContain('「引入文件夹」');
    expect(alertText()).toContain('pnpm tauri:dev');
  });

  it('桌面应用：返回文件系统，什么都不弹', async () => {
    mode.desktop = true;
    expect(requireFs('引入文件夹')).toBe(vfs.fs);
    await settle();
    expect(document.querySelector('.modal')).toBeNull();
  });
});

describe('saveWithFeedback', () => {
  let pinia: Pinia;

  /** 新建一个未命名标签页并写点内容 */
  async function untitledTab(): Promise<string> {
    const store = useWorkspaceStore(pinia);
    await store.createUntitledTab();
    const path = store.activeTabPath!;
    store.updateActiveContent('GET http://a.local\n');
    return path;
  }

  beforeEach(() => {
    pinia = freshPinia();
  });

  it('浏览器调试模式：没有保存，弹「需要桌面应用」；调用方据此不能把标签页关掉', async () => {
    const path = await untitledTab();
    expect(await saveWithFeedback(useWorkspaceStore(pinia), path)).toBe(false);
    await settle();
    expect(alertText()).toContain('「保存」');
  });

  it('只读示例标签页本来就不用保存：不算失败，也不弹「需要桌面应用」', async () => {
    const store = useWorkspaceStore(pinia);
    await store.openExample('get');
    expect(await saveWithFeedback(store)).toBe(false);
    await settle();
    expect(document.querySelector('.modal')).toBeNull();
  });

  it('写入失败：提示是哪个文件、为什么、下一步怎么办', async () => {
    mode.desktop = true;
    const path = await untitledTab();
    vi.spyOn(vfs.fs, 'writeFile').mockRejectedValue(new Error('disk full'));
    expect(await saveWithFeedback(useWorkspaceStore(pinia), path)).toBe(false);
    await settle();
    expect(alertText()).toContain('无法保存「Untitled.http」：disk full');
    expect(alertText()).toContain('另存为');
  });

  it('保存成功：返回 true，什么都不弹', async () => {
    mode.desktop = true;
    const path = await untitledTab();
    expect(await saveWithFeedback(useWorkspaceStore(pinia), path)).toBe(true);
    await settle();
    expect(document.querySelector('.modal')).toBeNull();
    // 未命名标签页转成了正式文件
    expect(vfs.calls).toContain('write:/ws/Untitled.http');
  });
});
