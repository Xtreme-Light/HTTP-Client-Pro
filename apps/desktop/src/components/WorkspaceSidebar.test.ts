import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useWorkspaceStore } from '../stores/workspace';
import { buttonByText } from '../test/dom';
import { clickDialogButton, currentModal, mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { currentDialog } from '../composables/useDialogs';

vi.mock('../lib/backend/fs', async () => {
  const { vfs } = await import('../test/vfs');
  return { getFs: () => vfs.fs };
});

import WorkspaceSidebar from './WorkspaceSidebar.vue';
import { resetVfs, vfs } from '../test/vfs';

/** 展开第一个（默认）根目录 */
async function expandDefaultRoot(wrapper: ReturnType<typeof mount>) {
  await wrapper.find('.root-node').trigger('click');
  await flushPromises();
}

const rootExpanded = (wrapper: ReturnType<typeof mount>) =>
  wrapper.find('.root-node').attributes('aria-expanded');

/** 重命名对话框里的「重命名」按钮（与右键菜单的同名菜单项区分开） */
const renameButton = (wrapper: ReturnType<typeof mount>) => buttonByText(wrapper.find('.modal'), '重命名');

/** 当前渲染出来的文件顺序（不含根目录行） */
function renderedNames(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('.children .tree-node .name').map((n) => n.text());
}

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  resetVfs();
});

afterEach(() => {
  vi.unstubAllGlobals();
  unmountDialogHost();
});

describe('WorkspaceSidebar tree freshness', () => {
  it('shows files written externally after expanding the root', async () => {
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();

    vfs.files.set('/ws/requests.http', '### hello');

    await expandDefaultRoot(wrapper);
    expect(wrapper.text()).toContain('requests.http');
  });

  it('toggles expand/collapse when clicking anywhere on the root row', async () => {
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    vfs.files.set('/ws/a.http', '### a');

    // 点击根目录行（非三角箭头）即可展开
    await wrapper.find('.root-node').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('a.http');
    expect(rootExpanded(wrapper)).toBe('true');

    // 再次点击收起
    await wrapper.find('.root-node').trigger('click');
    await flushPromises();
    expect(wrapper.text()).not.toContain('a.http');
    expect(rootExpanded(wrapper)).toBe('false');
  });

  it('refreshes an already expanded dir on fs change notification', async () => {
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);
    expect(wrapper.text()).toContain('（空）');

    // 保存「另存为」出来的新文件后通知工作区树
    vfs.files.set('/ws/saved.http', '### saved');
    useWorkspaceStore().notifyFsChange();
    await flushPromises();

    expect(wrapper.text()).toContain('saved.http');
  });
});

describe('WorkspaceSidebar file sorting', () => {
  it('sorts by name descending by default', async () => {
    vfs.files.set('/ws/20260923.http', '');
    vfs.files.set('/ws/20260924xxx.http', '');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    expect(renderedNames(wrapper)).toEqual(['20260924xxx.http', '20260923.http']);
  });

  it('switches to ascending when clicking the order button', async () => {
    vfs.files.set('/ws/20260923.http', '');
    vfs.files.set('/ws/20260924xxx.http', '');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    await wrapper.find('.sort-order-btn').trigger('click');
    await flushPromises();

    expect(renderedNames(wrapper)).toEqual(['20260923.http', '20260924xxx.http']);
    expect(wrapper.find('.sort-order-btn').text()).toBe('↑');
  });

  it('sorts by modified time when that field is selected', async () => {
    vfs.files.set('/ws/new-name.http', '');
    vfs.files.set('/ws/aaa.http', '');
    vfs.meta.set('/ws/new-name.http', { modifiedAt: 1000 });
    vfs.meta.set('/ws/aaa.http', { modifiedAt: 2000 });
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);
    expect(renderedNames(wrapper)).toEqual(['new-name.http', 'aaa.http']);

    await wrapper.find('.sort-select').setValue('modified');
    await flushPromises();

    expect(renderedNames(wrapper)).toEqual(['aaa.http', 'new-name.http']);
  });

  it('sorts by created time when that field is selected', async () => {
    vfs.files.set('/ws/new-name.http', '');
    vfs.files.set('/ws/aaa.http', '');
    vfs.meta.set('/ws/new-name.http', { createdAt: 3000, modifiedAt: 1000 });
    vfs.meta.set('/ws/aaa.http', { createdAt: 1000, modifiedAt: 3000 });
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    await wrapper.find('.sort-select').setValue('created');
    await flushPromises();

    expect(renderedNames(wrapper)).toEqual(['new-name.http', 'aaa.http']);
  });

  it('remembers the sort preference across remounts', async () => {
    vfs.files.set('/ws/a.http', '');
    const first = mount(WorkspaceSidebar);
    await flushPromises();
    await first.find('.sort-order-btn').trigger('click');

    const second = mount(WorkspaceSidebar);
    await flushPromises();
    expect(second.find('.sort-order-btn').text()).toBe('↑');
  });
});

/** 在根目录下某个条目（需已展开）上打开右键菜单并点击指定菜单项 */
async function pickMenuItem(wrapper: ReturnType<typeof mount>, name: string, label: string) {
  const node = wrapper.findAll('.children .tree-node')
    .find((n) => n.findAll('.name')[0]?.text() === name);
  if (!node) throw new Error(`tree node not found: ${name}`);
  await node.trigger('contextmenu', { clientX: 10, clientY: 10 });
  const item = wrapper.findAll('.menu .menu-item').find((b) => b.text() === label);
  if (!item) throw new Error(`menu item not found: ${label}`);
  await item.trigger('click');
  await flushPromises();
}

/** 右键 → 重命名 → 输入新名字 → 确定（根目录需已展开） */
async function renameViaMenu(wrapper: ReturnType<typeof mount>, name: string, newName: string) {
  await pickMenuItem(wrapper, name, '重命名');
  await wrapper.find('.modal input').setValue(newName);
  await renameButton(wrapper).trigger('click');
  await flushPromises();
}

describe('WorkspaceSidebar rename', () => {
  it('makes the open tab follow the renamed file instead of leaving it on the old path', async () => {
    vfs.files.set('/ws/Untitled.http', '### hello');
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/Untitled.http', 'Untitled.http', '### hello');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    await renameViaMenu(wrapper, 'Untitled.http', 'login.http');

    // 磁盘上是改名，不是复制
    expect(vfs.files.get('/ws/login.http')).toBe('### hello');
    expect(vfs.files.has('/ws/Untitled.http')).toBe(false);
    // 回归：此前标签页不跟随，仍挂在旧路径上，再保存会把 Untitled.http 重新建出来
    expect(ws.tabs.map((t) => [t.path, t.name])).toEqual([['/ws/login.http', 'login.http']]);
    expect(ws.currentFilePath).toBe('/ws/login.http');
    // 目录树刷新为新名字
    expect(wrapper.text()).toContain('login.http');
    expect(wrapper.text()).not.toContain('Untitled.http');
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
  });

  it('keeps the original extension when the new name has none', async () => {
    vfs.files.set('/ws/Untitled.http', '### hello');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    await renameViaMenu(wrapper, 'Untitled.http', 'login');

    expect([...vfs.files.keys()]).toEqual(['/ws/login.http']);
  });

  it('respects an extension typed by the user', async () => {
    vfs.files.set('/ws/Untitled.http', '### hello');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    await renameViaMenu(wrapper, 'Untitled.http', 'login.rest');

    expect([...vfs.files.keys()]).toEqual(['/ws/login.rest']);
  });

  it('renames a directory together with the tabs open under it and keeps it expanded', async () => {
    vfs.dirs.add('/ws/api');
    vfs.files.set('/ws/api/v1.http', '### v1');
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/api/v1.http', 'v1.http', '### v1');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);
    // 展开子目录
    const dirNode = wrapper.findAll('.children .tree-node')
      .find((n) => n.findAll('.name')[0]?.text() === 'api')!;
    await dirNode.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('v1.http');

    await renameViaMenu(wrapper, 'api', 'apis');

    expect(vfs.files.get('/ws/apis/v1.http')).toBe('### v1');
    expect(vfs.dirs.has('/ws/apis')).toBe(true);
    expect(ws.tabs.map((t) => [t.path, t.name])).toEqual([['/ws/apis/v1.http', 'v1.http']]);
    // 目录的展开状态跟随新路径，刷新后仍是展开的
    expect(wrapper.text()).toContain('v1.http');
  });

  it('refuses to rename onto an existing file instead of overwriting it', async () => {
    vfs.files.set('/ws/a.http', '### a');
    vfs.files.set('/ws/b.http', '### keep me');
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    await renameViaMenu(wrapper, 'a.http', 'b.http');

    // 错误写在对话框里（不弹系统对话框），说明原因和下一步
    expect(wrapper.find('.modal .field-error').text()).toBe('「b.http」已存在，请换一个名称。');
    expect(vfs.files.get('/ws/a.http')).toBe('### a');
    expect(vfs.files.get('/ws/b.http')).toBe('### keep me');
    // 标签页没动；对话框留着让用户换个名字
    expect(ws.tabs[0].path).toBe('/ws/a.http');
    expect(wrapper.find('.modal-overlay').exists()).toBe(true);
  });

  it('rejects names containing path separators', async () => {
    vfs.files.set('/ws/a.http', '### a');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await expandDefaultRoot(wrapper);

    await renameViaMenu(wrapper, 'a.http', '../a.http');

    expect(wrapper.find('.modal .field-error').text()).toContain('名称不能包含路径分隔符');
    expect([...vfs.files.keys()]).toEqual(['/ws/a.http']);
  });

  it('offers the real directory name (not the workspace alias) when renaming a root', async () => {
    // 根目录本身也是个目录条目
    vfs.dirs.add('/ws');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await wrapper.find('.root-node').trigger('contextmenu', { clientX: 10, clientY: 10 });
    await wrapper.findAll('.menu .menu-item').find((b) => b.text() === '重命名')!.trigger('click');

    // 别名 Default 不能当目录名用 — 否则一回车就把 ~/.http-client-pro 改名成 ~/Default
    const input = wrapper.find('.modal input').element as HTMLInputElement;
    expect(input.value).toBe('ws');

    await wrapper.find('.modal input').setValue('ws2');
    await renameButton(wrapper).trigger('click');
    await flushPromises();

    // 根目录跟着走，别名保留（侧栏行显示的仍是 Default）
    expect(useWorkspaceStore().roots.map((r) => [r.name, r.path])).toEqual([['Default', '/ws2']]);
    expect(wrapper.text()).toContain('Default');
  });
});

describe('WorkspaceSidebar delete', () => {
  it('closes the clean tab of a deleted file and drops it from the tree', async () => {
    vfs.files.set('/ws/a.http', '### a');
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await mountDialogHost();
    await expandDefaultRoot(wrapper);
    expect(wrapper.text()).toContain('a.http');

    await pickMenuItem(wrapper, 'a.http', '删除');
    // 删除是破坏性操作：先在应用内确认，确认按钮用危险色
    const modal = await currentModal();
    expect(modal.attributes('role')).toBe('dialog');
    expect(modal.text()).toContain('将删除该文件');
    expect(currentDialog.value).toMatchObject({ kind: 'confirm', danger: true, confirmText: '删除' });
    expect(vfs.files.has('/ws/a.http')).toBe(true);
    await clickDialogButton('删除');

    expect(vfs.files.has('/ws/a.http')).toBe(false);
    expect(ws.tabs).toHaveLength(0);
    expect(wrapper.text()).not.toContain('a.http');
  });

  it('keeps the file when the delete confirmation is cancelled', async () => {
    vfs.files.set('/ws/a.http', '### a');
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await mountDialogHost();
    await expandDefaultRoot(wrapper);

    await pickMenuItem(wrapper, 'a.http', '删除');
    await clickDialogButton('取消');

    expect(vfs.files.has('/ws/a.http')).toBe(true);
    expect(currentDialog.value).toBeNull();
    expect(wrapper.find('.menu').exists()).toBe(false);
  });

  it('reports a failed delete in an in-app dialog instead of alert()', async () => {
    vfs.files.set('/ws/a.http', '### a');
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await mountDialogHost();
    await expandDefaultRoot(wrapper);

    vfs.failDelete = true;
    await pickMenuItem(wrapper, 'a.http', '删除');
    await clickDialogButton('删除');

    expect(alert).not.toHaveBeenCalled();
    const modal = await currentModal();
    expect(modal.find('.modal-title').text()).toBe('删除失败');
    expect(modal.text()).toContain('permission denied');
    expect(modal.text()).toContain('请确认该条目仍然存在');
    expect(vfs.files.has('/ws/a.http')).toBe(true);
  });

  it('keeps a tab with unsaved edits when its file is deleted', async () => {
    vfs.files.set('/ws/a.http', '### a');
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    ws.updateActiveContent('### unsaved');
    ws.markDirty();
    const wrapper = mount(WorkspaceSidebar);
    await flushPromises();
    await mountDialogHost();
    await expandDefaultRoot(wrapper);

    await pickMenuItem(wrapper, 'a.http', '删除');
    await clickDialogButton('删除');

    expect(vfs.files.has('/ws/a.http')).toBe(false);
    // 未保存的编辑只在内存里 — 标签页留着，保存时文件会被重新创建
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/a.http']);
    expect(ws.isDirty).toBe(true);
  });
});
