import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useWorkspaceStore } from './stores/workspace';
import { useRequestStore } from './stores/request';
import { useRequestsStore } from './stores/requests';
import { useSettingsStore } from './stores/settings';

/** 内存虚拟文件系统 — 模拟 Tauri 侧的文件命令 */
const vfs = vi.hoisted(() => ({
  files: new Map<string, string>(),
  calls: [] as string[],
  /** 「另存为」对话框返回的路径 */
  savePath: null as string | null,
}));

vi.mock('./lib/backend/fs', () => ({
  getFs: () => ({
    async listDir(path: string) {
      const items: { name: string; path: string; isDir: boolean }[] = [];
      for (const p of vfs.files.keys()) {
        if (p.substring(0, p.lastIndexOf('/')) === path) {
          items.push({ name: p.slice(p.lastIndexOf('/') + 1), path: p, isDir: false });
        }
      }
      return items;
    },
    async readFile(path: string) {
      const c = vfs.files.get(path);
      if (c === undefined) throw new Error(`Failed to read file: ${path}`);
      return c;
    },
    async writeFile(path: string, content: string) {
      vfs.calls.push(`write:${path}`);
      vfs.files.set(path, content);
    },
    async createFile(path: string) { vfs.files.set(path, ''); },
    async createDir() { /* noop */ },
    async renamePath() { /* noop */ },
    async deleteFile(path: string) { vfs.files.delete(path); },
    async getDefaultWorkspace() { return '/ws'; },
    async pickDirectory() { return null; },
    async pickFile() { return null; },
    async pickSavePath() { return vfs.savePath; },
  }),
}));

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ setZoom: async () => { /* noop */ } }),
}));

/** 记录 Tauri 关窗钩子与销毁调用，用于验证退出前落盘 */
const win = vi.hoisted(() => ({
  closeHandlers: [] as ((event: { preventDefault: () => void }) => Promise<void>)[],
  destroyed: 0,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: { preventDefault: () => void }) => Promise<void>) => {
      win.closeHandlers.push(handler);
      return () => { /* unlisten */ };
    },
    destroy: async () => { win.destroyed++; },
  }),
}));

vi.mock('./composables/useRunCurrent', () => ({
  detectAdapter: () => ({}),
  setBackendAdapter: () => { /* noop */ },
  setParallelConfirmHandler: () => { /* noop */ },
  useRunCurrent: () => ({ run: async () => { /* noop */ }, rerun: async () => { /* noop */ } }),
}));

vi.mock('./lib/backend', () => ({ detectAdapter: () => ({}) }));

import App from './App.vue';

/** 编辑器等重型子组件与启动逻辑无关，直接桩掉 */
const STUBS = {
  TitleBar: true,
  EditorPane: true,
  EditorTabBar: true,
  SettingsPane: true,
  ResponsePane: true,
  RequestPanel: true,
  Splitpanes: { template: '<div><slot /></div>' },
  Pane: { template: '<div><slot /></div>' },
};

/**
 * 本用例挂载的 App 实例 — 用例结束后统一卸载。
 * 不卸载的话，旧实例的 window 监听器会继续响应后面用例派发的事件，
 * 而旧 store 的 action 一执行就把 Pinia 的活动实例切回旧 store，断言全读到上一个用例的状态。
 */
const mountedApps: ReturnType<typeof mount>[] = [];

function mountApp() {
  const wrapper = mount(App, { global: { stubs: STUBS } });
  mountedApps.push(wrapper);
  return wrapper;
}

afterEach(() => {
  mountedApps.splice(0).forEach((w) => w.unmount());
});

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  vfs.files.clear();
  vfs.calls.length = 0;
  vfs.savePath = null;
  win.closeHandlers.length = 0;
  win.destroyed = 0;
});

describe('first launch bootstrap', () => {
  it('starts blank without tabs and does not create any default file', async () => {
    mountApp();
    await flushPromises();

    const ws = useWorkspaceStore();
    expect(ws.tabs).toEqual([]);
    expect(useRequestStore().source).toBe('');
    expect(vfs.calls.filter((c) => c.startsWith('write:'))).toEqual([]);
    // Default 工作区根仍由侧栏初始化
    expect(ws.roots.map((r) => r.path)).toEqual(['/ws']);
  });

  it('saves the latest tab content, not the debounced editor store', async () => {
    mountApp();
    await flushPromises();

    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### init');
    // 模拟编辑器输入：标签页内容同步更新，requestStore 仍在防抖窗口内
    ws.updateActiveContent('### edited');
    ws.markDirty();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await flushPromises();

    expect(vfs.files.get('/ws/a.http')).toBe('### edited');
    expect(ws.isDirty).toBe(false);
  });

  it('saves an untitled tab into the default workspace on Ctrl+S', async () => {
    mountApp();
    await flushPromises();

    const ws = useWorkspaceStore();
    await ws.createUntitledTab();
    ws.updateActiveContent('### new');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await flushPromises();

    expect(vfs.files.get('/ws/Untitled.http')).toBe('### new');
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/Untitled.http']);
    expect(ws.isDirty).toBe(false);
  });
});

describe('save as', () => {
  function dispatchSaveAs(detail: { path?: string } = {}) {
    window.dispatchEvent(new CustomEvent('app:save-as', { detail }));
  }

  it('keeps the request history of an untitled tab attached to the saved file', async () => {
    mountApp();
    await flushPromises();

    const ws = useWorkspaceStore();
    await ws.createUntitledTab();
    useRequestsStore().startRun({
      identityKey: 'untitled-1::登录', name: '登录', method: 'POST', target: 'http://x/post',
      filePath: 'untitled-1', source: '',
    });
    vfs.savePath = '/ws/login.http';

    dispatchSaveAs();
    await flushPromises();

    expect(ws.tabs.map((t) => [t.path, t.name])).toEqual([['/ws/login.http', 'login.http']]);
    expect(ws.isDirty).toBe(false);
    expect(useRequestsStore().entries[0]).toMatchObject({
      filePath: '/ws/login.http', identityKey: '/ws/login.http::登录',
    });
  });

  it('does not evict another tab when saving an untitled tab at the tab limit', async () => {
    mountApp();
    await flushPromises();
    useSettingsStore().maxTabs = 2;
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await ws.createUntitledTab();
    vfs.savePath = '/ws/new.http';

    dispatchSaveAs();
    await flushPromises();

    // 未命名标签是被替换而不是新增：不弹淘汰询问，也不挤掉 a.http
    expect(ws.pendingEviction).toBeNull();
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/a.http', '/ws/new.http']);
  });
});

describe('session persistence', () => {
  const SESSION_KEY = 'http-client-pro:session';

  afterEach(() => {
    vi.useRealTimers();
  });

  function readSession(): { tabs: { path: string; content: string; isDirty: boolean }[]; activeTabPath: string } {
    const raw = localStorage.getItem(SESSION_KEY);
    expect(raw, 'session should be written to localStorage').toBeTruthy();
    return JSON.parse(raw!);
  }

  it('autosaves the session without any unload event', async () => {
    vi.useFakeTimers();
    mountApp();
    await vi.advanceTimersByTimeAsync(400);

    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await vi.advanceTimersByTimeAsync(400);

    const session = readSession();
    expect(session.activeTabPath).toBe('/ws/a.http');
    expect(session.tabs.map((t) => t.path)).toEqual(['/ws/a.http']);
  });

  it('flushes the session when Tauri requests the window to close', async () => {
    mountApp();
    await flushPromises();

    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### init');
    ws.updateActiveContent('### latest');
    ws.markDirty();

    // 关窗请求：必须先落盘现场，再销毁窗口（beforeunload 在 Tauri 中不可靠）
    const event = { preventDefault: vi.fn() };
    await win.closeHandlers.at(-1)!(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(win.destroyed).toBe(1);
    const session = readSession();
    expect(session.tabs[0].content).toBe('### latest');
    expect(session.tabs[0].isDirty).toBe(true);
  });

  it('restores the previous session without writing any file', async () => {
    vfs.files.set('/ws/a.http', '### from disk');
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      tabs: [
        { path: '/ws/a.http', name: 'a.http', content: '### stale', isDirty: false, type: 'file' },
        { path: '/ws/b.http', name: 'b.http', content: '### unsaved', isDirty: true, type: 'file' },
      ],
      activeTabPath: '/ws/a.http',
    }));

    mountApp();
    await flushPromises();

    const ws = useWorkspaceStore();
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/a.http', '/ws/b.http']);
    // 干净标签采用磁盘上的最新内容，脏标签保留未保存的编辑
    expect(ws.getTab('/ws/a.http')!.content).toBe('### from disk');
    expect(ws.getTab('/ws/b.http')!.content).toBe('### unsaved');
    expect(useRequestStore().source).toBe('### from disk');
    expect(vfs.calls.filter((c) => c.startsWith('write:'))).toEqual([]);
  });
});
