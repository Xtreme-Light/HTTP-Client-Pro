import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useWorkspaceStore, isToolTab, isUntitledPath } from './workspace';
import { useRequestStore } from './request';
import { useRequestsStore } from './requests';
import { useSettingsStore } from './settings';

/** 内存虚拟文件系统 — 模拟 Tauri 侧的文件读写 */
const vfs = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('../lib/backend/fs', () => ({
  getFs: () => ({
    async listDir() { return []; },
    async readFile(path: string) {
      const c = vfs.files.get(path);
      if (c === undefined) throw new Error(`Failed to read file: ${path}`);
      return c;
    },
    async writeFile(path: string, content: string) { vfs.files.set(path, content); },
    async createFile(path: string) { vfs.files.set(path, ''); },
    async createDir() { /* noop */ },
    async renamePath() { /* noop */ },
    async deleteFile(path: string) { vfs.files.delete(path); },
    async getDefaultWorkspace() { return '/ws'; },
    async pickDirectory() { return null; },
    async pickFile() { return null; },
  }),
}));

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  vfs.files.clear();
});

describe('workspace store openFile', () => {
  it('creates a tab and syncs the editor source', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    expect(ws.tabs).toHaveLength(1);
    expect(ws.currentFilePath).toBe('/ws/a.http');
    expect(useRequestStore().source).toBe('### a');
  });

  it('adopts new content when re-opening a clean tab (save-as over an open file)', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### old');
    await ws.openFile('/ws/a.http', 'a.http', '### new');
    expect(ws.tabs).toHaveLength(1);
    expect(ws.getTab('/ws/a.http')?.content).toBe('### new');
    expect(useRequestStore().source).toBe('### new');
  });

  it('keeps unsaved edits when re-opening a dirty tab', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### old');
    ws.updateActiveContent('### editing');
    ws.markDirty();
    await ws.openFile('/ws/a.http', 'a.http', '### from disk');
    expect(ws.getTab('/ws/a.http')?.content).toBe('### editing');
    expect(ws.isDirty).toBe(true);
  });
});

describe('workspace store path normalization (Windows separators)', () => {
  it('treats backslash and forward-slash paths as the same file (no duplicate tab)', async () => {
    const ws = useWorkspaceStore();
    // 引导块拼接：反斜杠目录 + 正斜杠文件名
    await ws.openFile('C:\\Users\\me\\.http-client-pro/requests.http', 'requests.http', '### a');
    // 工作区树条目：全反斜杠
    await ws.openFile('C:\\Users\\me\\.http-client-pro\\requests.http', 'requests.http', '### a');
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0].path).toBe('C:/Users/me/.http-client-pro/requests.http');
  });

  it('closeTab / switchTab / getTab match regardless of separator', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('C:\\ws\\a.http', 'a.http', '### a');
    expect(ws.getTab('C:/ws/a.http')).toBeDefined();
    expect(ws.getTab('C:\\ws\\a.http')).toBeDefined();
    await ws.openFile('C:\\ws\\b.http', 'b.http', '### b');
    ws.switchTab('C:\\ws\\a.http');
    expect(ws.currentFilePath).toBe('C:/ws/a.http');
    ws.closeTab('C:\\ws\\b.http');
    expect(ws.tabs).toHaveLength(1);
  });

  it('markTabClean matches regardless of separator', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('C:\\ws\\a.http', 'a.http', '### a');
    ws.markDirty();
    expect(ws.isDirty).toBe(true);
    ws.markTabClean('C:/ws/a.http');
    expect(ws.getTab('C:\\ws\\a.http')?.isDirty).toBe(false);
  });
});

describe('workspace store legacy session (pre-normalization localStorage)', () => {
  const SESSION_KEY = 'http-client-pro:session';
  const ROOTS_KEY = 'http-client-pro:workspaces';
  // 旧版本引导块拼接出的混合分隔符路径 与 工作区树的全反斜杠路径
  const MIXED = 'C:\\Users\\me\\.http-client-pro/requests.http';
  const BACKSLASH = 'C:\\Users\\me\\.http-client-pro\\requests.http';
  const NORMALIZED = 'C:/Users/me/.http-client-pro/requests.http';

  function seedSession(tabs: unknown[], activeTabPath: string | null) {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tabs, activeTabPath }));
  }

  it('merges separator-only duplicates into a single closable tab', () => {
    seedSession([
      { path: MIXED, name: 'requests.http', content: '### a', isDirty: false, type: 'file' },
      { path: BACKSLASH, name: 'requests.http', content: '### a', isDirty: false, type: 'file' },
    ], BACKSLASH);

    const ws = useWorkspaceStore();
    expect(ws.restoreSession()).toBe(true);
    expect(ws.tabs.map((t) => t.path)).toEqual([NORMALIZED]);
    expect(ws.currentFilePath).toBe(NORMALIZED);
    expect(useRequestStore().source).toBe('### a');

    // 标签栏关闭按钮回传的就是 tab.path，必须能命中并移除
    ws.closeTab(ws.tabs[0].path);
    expect(ws.tabs).toHaveLength(0);
    expect(ws.currentFilePath).toBeNull();
  });

  it('keeps the dirty copy when merging duplicates', () => {
    seedSession([
      { path: MIXED, name: 'requests.http', content: '### from disk', isDirty: false, type: 'file' },
      { path: BACKSLASH, name: 'requests.http', content: '### unsaved', isDirty: true, type: 'file' },
    ], MIXED);

    const ws = useWorkspaceStore();
    expect(ws.restoreSession()).toBe(true);
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0].content).toBe('### unsaved');
    expect(ws.isDirty).toBe(true);
  });

  it('normalizes the restored active tab path and keeps other tabs in order', () => {
    seedSession([
      { path: 'C:\\ws\\a.http', name: 'a.http', content: '### a', isDirty: false, type: 'file' },
      { path: BACKSLASH, name: 'requests.http', content: '### b', isDirty: false, type: 'file' },
    ], BACKSLASH);

    const ws = useWorkspaceStore();
    expect(ws.restoreSession()).toBe(true);
    expect(ws.tabs.map((t) => t.path)).toEqual(['C:/ws/a.http', NORMALIZED]);
    expect(ws.currentFilePath).toBe(NORMALIZED);
    expect(useRequestStore().source).toBe('### b');
  });

  it('normalizes legacy workspace roots so Default is not added twice', () => {
    localStorage.setItem(ROOTS_KEY, JSON.stringify([
      { id: '1', name: 'Default', path: 'C:\\Users\\me\\.http-client-pro', isLinked: false },
    ]));

    const ws = useWorkspaceStore();
    ws.load();
    expect(ws.roots.map((r) => r.path)).toEqual(['C:/Users/me/.http-client-pro']);

    ws.addRoot('C:/Users/me/.http-client-pro', 'Default');
    expect(ws.roots).toHaveLength(1);
  });
});

describe('workspace store fs change notification', () => {
  it('notifyFsChange bumps fsRevision', () => {
    const ws = useWorkspaceStore();
    const before = ws.fsRevision;
    ws.notifyFsChange();
    expect(ws.fsRevision).toBe(before + 1);
  });
});

describe('workspace store untitled tabs', () => {
  it('isUntitledPath matches only untitled-N paths', () => {
    expect(isUntitledPath('untitled-1')).toBe(true);
    expect(isUntitledPath('untitled-12')).toBe(true);
    expect(isUntitledPath('/ws/untitled-1.http')).toBe(false);
    expect(isUntitledPath('untitled.http')).toBe(false);
  });

  it('createUntitledTab creates sequential non-conflicting tabs', async () => {
    const ws = useWorkspaceStore();
    await ws.createUntitledTab();
    expect(ws.tabs[0]).toMatchObject({ path: 'untitled-1', name: 'Untitled.http', content: '' });
    expect(ws.currentFilePath).toBe('untitled-1');

    await ws.createUntitledTab();
    expect(ws.tabs[1]).toMatchObject({ path: 'untitled-2', name: 'Untitled-2.http' });

    // 关闭第一个后再新建，应复用 untitled-1 而不产生冲突
    ws.closeTab('untitled-1');
    await ws.createUntitledTab();
    expect(ws.tabs.map((t) => t.path)).toEqual(['untitled-2', 'untitled-1']);
  });

  it('saveTab saves an untitled tab into the default workspace and converts it in place', async () => {
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    await ws.createUntitledTab();
    ws.updateActiveContent('### hello');
    ws.markDirty();

    expect(await ws.saveTab()).toBe(true);
    expect(vfs.files.get('/ws/Untitled.http')).toBe('### hello');
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0]).toMatchObject({ path: '/ws/Untitled.http', name: 'Untitled.http', isDirty: false });
    expect(ws.currentFilePath).toBe('/ws/Untitled.http');
  });

  it('saveTab picks a unique name when Untitled.http already exists on disk', async () => {
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    vfs.files.set('/ws/Untitled.http', '### existing');
    await ws.createUntitledTab();
    ws.updateActiveContent('### new');

    expect(await ws.saveTab()).toBe(true);
    expect(vfs.files.get('/ws/Untitled.http')).toBe('### existing');
    expect(vfs.files.get('/ws/Untitled-2.http')).toBe('### new');
    expect(ws.tabs[0].path).toBe('/ws/Untitled-2.http');
  });

  it('saveTab falls back to the backend default workspace when no root is present', async () => {
    const ws = useWorkspaceStore();
    await ws.createUntitledTab();
    ws.updateActiveContent('### fallback');

    expect(await ws.saveTab()).toBe(true);
    expect(vfs.files.get('/ws/Untitled.http')).toBe('### fallback');
  });

  it('saveTab writes a regular file tab and marks it clean', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### old');
    ws.updateActiveContent('### edited');
    ws.markDirty();
    expect(ws.isDirty).toBe(true);

    expect(await ws.saveTab()).toBe(true);
    expect(vfs.files.get('/ws/a.http')).toBe('### edited');
    expect(ws.isDirty).toBe(false);
  });
});

describe('workspace store tab capacity eviction', () => {
  /** 打开 n 个已保存（clean）文件标签 */
  async function openCleanFiles(ws: ReturnType<typeof useWorkspaceStore>, paths: string[]) {
    for (const p of paths) {
      await ws.openFile(p, p.split('/').pop()!, `### ${p}`);
    }
  }

  it('evicts the earliest-opened clean tab when exceeding maxTabs', async () => {
    const settings = useSettingsStore();
    settings.maxTabs = 3;
    const ws = useWorkspaceStore();
    // 用递增的 openedAt 保证淘汰顺序确定
    await openCleanFiles(ws, ['/ws/a.http', '/ws/b.http', '/ws/c.http']);
    ws.tabs.forEach((t, i) => { t.openedAt = 1000 + i; });

    await ws.openFile('/ws/d.http', 'd.http', '### d');
    // 最早打开的 a.http 被淘汰，总数保持在上限
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/b.http', '/ws/c.http', '/ws/d.http']);
    expect(ws.pendingEviction).toBeNull();
  });

  it('skips capacity when skipCapacity is set (untitled conversion)', async () => {
    const settings = useSettingsStore();
    settings.maxTabs = 1;
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    await ws.createUntitledTab();
    ws.updateActiveContent('### keep');
    // 转正走 skipCapacity，不应因超限淘汰自身或触发弹窗
    expect(await ws.saveTab()).toBe(true);
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/Untitled.http']);
  });

  it('asks for confirmation via pendingEviction when all file tabs are dirty', async () => {
    const settings = useSettingsStore();
    settings.maxTabs = 2;
    const ws = useWorkspaceStore();
    await openCleanFiles(ws, ['/ws/a.http', '/ws/b.http']);
    ws.tabs.forEach((t, i) => { t.openedAt = 1000 + i; });
    // 两个都置为未保存，modifiedAt 递增使 a.http 成为候选
    ws.tabs.forEach((t, i) => { t.isDirty = true; t.modifiedAt = 2000 + i; });

    // 不 await：openFile 会阻塞在弹窗 Promise 上
    const opening = ws.openFile('/ws/c.http', 'c.http', '### c');
    await Promise.resolve();
    expect(ws.pendingEviction).toMatchObject({ path: '/ws/a.http', name: 'a.http' });

    ws.resolveEviction('discard');
    await opening;
    expect(ws.pendingEviction).toBeNull();
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/b.http', '/ws/c.http']);
  });

  it('cancels opening when the eviction is cancelled', async () => {
    const settings = useSettingsStore();
    settings.maxTabs = 1;
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    ws.tabs[0].isDirty = true;

    const opening = ws.openFile('/ws/b.http', 'b.http', '### b');
    await Promise.resolve();
    expect(ws.pendingEviction).toMatchObject({ path: '/ws/a.http' });

    ws.resolveEviction('cancel');
    await opening;
    // 取消后不打开新标签，原标签保留
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/a.http']);
    expect(ws.pendingEviction).toBeNull();
  });

  it('does not evict settings / example tabs', async () => {
    const settings = useSettingsStore();
    settings.maxTabs = 2;
    const ws = useWorkspaceStore();
    ws.openSettings();
    ws.openExample('get');
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await ws.openFile('/ws/b.http', 'b.http', '### b');
    // 设置与示例标签永不参与淘汰，只淘汰文件标签
    expect(ws.getTab('__settings__')).toBeDefined();
    expect(ws.getTab('__example_get__')).toBeDefined();
    expect(ws.tabs.filter((t) => t.type === 'file').length).toBeLessThanOrEqual(2);
  });
});

/** 在请求集合里登记一次执行（模拟用户跑过这个请求） */
function recordRun(identityKey: string, filePath: string | null) {
  useRequestsStore().startRun({
    identityKey,
    name: null,
    method: 'GET',
    target: 'http://x/',
    filePath,
    source: '',
  });
}

describe('workspace store rename sync (sidebar 重命名)', () => {
  it('makes the open tab follow the renamed file so a later save writes to the new path', async () => {
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    await ws.openFile('/ws/Untitled.http', 'Untitled.http', '### hello');
    ws.updateActiveContent('### edited');
    ws.markDirty();

    ws.syncRenamedPath('/ws/Untitled.http', '/ws/login.http');

    expect(ws.tabs).toHaveLength(1);
    // 路径与显示名跟随，内容和未保存标记都保留
    expect(ws.tabs[0]).toMatchObject({
      path: '/ws/login.http', name: 'login.http', content: '### edited', isDirty: true,
    });
    expect(ws.currentFilePath).toBe('/ws/login.http');
    expect(localStorage.getItem('http-client-pro:current-file')).toBe('/ws/login.http');

    // 回归：重命名后保存必须落到新路径，不能把旧文件名 Untitled.http 重新建出来
    expect(await ws.saveTab()).toBe(true);
    expect(vfs.files.get('/ws/login.http')).toBe('### edited');
    expect(vfs.files.has('/ws/Untitled.http')).toBe(false);
    expect(ws.isDirty).toBe(false);
  });

  it('retargets every tab under a renamed directory and leaves unrelated tabs alone', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/api/v1.http', 'v1.http', '### v1');
    await ws.openFile('/ws/api/sub/v2.http', 'v2.http', '### v2');
    await ws.openFile('/ws/other.http', 'other.http', '### other');
    ws.openSettings();
    ws.switchTab('/ws/api/v1.http');

    ws.syncRenamedPath('/ws/api', '/ws/apis');

    expect(ws.tabs.map((t) => t.path)).toEqual([
      '/ws/apis/v1.http', '/ws/apis/sub/v2.http', '/ws/other.http', '__settings__',
    ]);
    // 子文件只是换了目录，显示名不变
    expect(ws.tabs[0].name).toBe('v1.http');
    expect(ws.tabs[1].name).toBe('v2.http');
    expect(ws.currentFilePath).toBe('/ws/apis/v1.http');
  });

  it('does not move focus when a background tab is renamed', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await ws.openFile('/ws/b.http', 'b.http', '### b');

    ws.syncRenamedPath('/ws/a.http', '/ws/renamed.http');

    expect(ws.currentFilePath).toBe('/ws/b.http');
    expect(ws.getTab('/ws/renamed.http')?.name).toBe('renamed.http');
    expect(ws.getTab('/ws/a.http')).toBeUndefined();
  });

  it('matches the old path regardless of separator', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('C:\\ws\\Untitled.http', 'Untitled.http', '### a');

    ws.syncRenamedPath('C:/ws/Untitled.http', 'C:\\ws\\login.http');

    expect(ws.tabs[0].path).toBe('C:/ws/login.http');
    expect(ws.currentFilePath).toBe('C:/ws/login.http');
  });

  it('keeps request history attached to the renamed file', async () => {
    recordRun('/ws/Untitled.http::登录', '/ws/Untitled.http');
    recordRun('/ws/other.http::x', '/ws/other.http');
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/Untitled.http', 'Untitled.http', '### hello');

    ws.syncRenamedPath('/ws/Untitled.http', '/ws/login.http');

    // 身份键跟着改，下一次执行才会归并到同一条记录而不是另起一条
    expect(useRequestsStore().entries.map((e) => [e.filePath, e.identityKey])).toEqual([
      ['/ws/other.http', '/ws/other.http::x'],
      ['/ws/login.http', '/ws/login.http::登录'],
    ]);
  });

  it('moves the workspace root when the root directory itself is renamed', () => {
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    ws.addRoot('/home/me/api-tests', undefined, true);

    ws.syncRenamedPath('/home/me/api-tests', '/home/me/api-tests-v2');

    // 取自目录名的显示名跟随；别名 Default 保持不变
    expect(ws.roots.map((r) => [r.name, r.path])).toEqual([
      ['Default', '/ws'],
      ['api-tests-v2', '/home/me/api-tests-v2'],
    ]);
    expect(JSON.parse(localStorage.getItem('http-client-pro:workspaces')!)).toHaveLength(2);
  });
});

describe('workspace store untitled tab → saved file', () => {
  it('saveTab moves requests registered under the temporary path to the saved file', async () => {
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    await ws.createUntitledTab();
    recordRun('untitled-1::登录', 'untitled-1');

    await ws.saveTab();

    expect(useRequestsStore().entries[0]).toMatchObject({
      filePath: '/ws/Untitled.http',
      identityKey: '/ws/Untitled.http::登录',
    });
  });
});

describe('workspace store delete sync (sidebar 删除)', () => {
  it('closes clean tabs of a deleted file and keeps the ones with unsaved edits', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await ws.openFile('/ws/b.http', 'b.http', '### b');
    ws.updateActiveContent('### unsaved');
    ws.markDirty();
    ws.switchTab('/ws/a.http');

    ws.forgetDeletedPath('/ws/a.http');

    // 被删的是激活标签 → 焦点落到剩余标签
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/b.http']);
    expect(ws.currentFilePath).toBe('/ws/b.http');
    expect(ws.isDirty).toBe(true);
  });

  it('closes every clean tab under a deleted directory', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/api/v1.http', 'v1.http', '### v1');
    await ws.openFile('/ws/api/sub/v2.http', 'v2.http', '### v2');
    await ws.openFile('/ws/other.http', 'other.http', '### other');

    ws.forgetDeletedPath('/ws/api');

    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/other.http']);
    // 删的是非激活标签时焦点不动
    expect(ws.currentFilePath).toBe('/ws/other.http');
  });

  it('removes a deleted root from the workspace list', async () => {
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    await ws.openFile('/ws/a.http', 'a.http', '### a');

    ws.forgetDeletedPath('/ws');

    expect(ws.roots).toHaveLength(0);
    expect(ws.tabs).toHaveLength(0);
  });

  it('keeps request history of deleted files (re-run falls back to the last snapshot)', async () => {
    recordRun('/ws/a.http::登录', '/ws/a.http');
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');

    ws.forgetDeletedPath('/ws/a.http');

    expect(useRequestsStore().entries[0]).toMatchObject({ filePath: '/ws/a.http' });
  });
});

describe('workspace store environment tab', () => {
  it('openEnvironment opens a single tool tab and brings it back when asked again', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');

    ws.openEnvironment();

    expect(ws.getTab('__environment__')).toMatchObject({ name: '环境变量', type: 'environment', isDirty: false });
    expect(ws.isEnvironmentActive).toBe(true);
    expect(ws.isSettingsActive).toBe(false);
    // 工具页上没有可保存的东西：Ctrl+S 不该去保存上一个文件
    expect(ws.canSave).toBe(false);

    ws.switchTab('/ws/a.http');
    expect(ws.isEnvironmentActive).toBe(false);
    ws.openEnvironment();
    expect(ws.tabs.filter((t) => t.type === 'environment')).toHaveLength(1);
    expect(ws.activeTabPath).toBe('__environment__');
  });

  it('the environment tab does not use up tab capacity', async () => {
    useSettingsStore().maxTabs = 2;
    const ws = useWorkspaceStore();
    ws.openEnvironment();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await ws.openFile('/ws/b.http', 'b.http', '### b');

    expect(ws.pendingEviction).toBeNull();
    expect(ws.getTab('__environment__')).toBeDefined();
  });

  it('the environment tab is saved with the session and restored after a restart', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    ws.openEnvironment();
    ws.saveSession();

    // 新的 Pinia 实例 = 重启之后
    setActivePinia(createPinia());
    const fresh = useWorkspaceStore();

    expect(fresh.restoreSession()).toBe(true);
    expect(fresh.getTab('__environment__')).toMatchObject({ type: 'environment', name: '环境变量' });
    expect(fresh.isEnvironmentActive).toBe(true);
  });

  it('isToolTab: settings and environment are tool tabs; files and examples are not', () => {
    expect(isToolTab({ type: 'settings' })).toBe(true);
    expect(isToolTab({ type: 'environment' })).toBe(true);
    expect(isToolTab({ type: 'file' })).toBe(false);
    expect(isToolTab({ type: 'example' })).toBe(false);
  });
});
