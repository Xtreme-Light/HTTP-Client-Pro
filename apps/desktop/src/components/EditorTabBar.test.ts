import { describe, it, expect, beforeEach, vi } from 'vitest';
import { nextTick } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useWorkspaceStore } from '../stores/workspace';
import { buttonByText, keydown } from '../test/dom';

vi.mock('../lib/backend/fs', async () => {
  const { vfs } = await import('../test/vfs');
  return { getFs: () => vfs.fs };
});

import EditorTabBar from './EditorTabBar.vue';
import { resetVfs, vfs } from '../test/vfs';

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  resetVfs();
  document.body.innerHTML = '';
});

describe('EditorTabBar double-click to create', () => {
  it('creates an Untitled.http tab when double-clicking the blank area', async () => {
    const wrapper = mount(EditorTabBar);
    const ws = useWorkspaceStore();

    await wrapper.find('.bar-blank').trigger('dblclick');
    await flushPromises();
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0]).toMatchObject({ path: 'untitled-1', name: 'Untitled.http' });
  });

  it('does not create a tab when double-clicking on an existing tab', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    const wrapper = mount(EditorTabBar);

    await wrapper.find('.editor-tab').trigger('dblclick');
    await flushPromises();
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0].path).toBe('/ws/a.http');
  });

  it('单击空白区不新建（等双击），键盘激活（click.detail 为 0）才新建', async () => {
    const ws = useWorkspaceStore();
    const wrapper = mount(EditorTabBar, { attachTo: document.body });
    const blank = wrapper.find('.bar-blank').element as HTMLButtonElement;

    blank.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await flushPromises();
    expect(ws.tabs).toHaveLength(0);

    // <button> 上按 Enter：浏览器默认行为是触发 detail 为 0 的 click
    blank.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await flushPromises();
    expect(ws.tabs).toHaveLength(1);
    wrapper.unmount();
  });
});

describe('EditorTabBar close dialog for untitled tabs', () => {
  async function mountDirtyUntitled() {
    const ws = useWorkspaceStore();
    ws.addRoot('/ws', 'Default');
    await ws.createUntitledTab();
    ws.updateActiveContent('### hello');
    ws.markDirty();
    const wrapper = mount(EditorTabBar, { attachTo: document.body });
    await wrapper.find('.tab-close').trigger('click');
    await flushPromises();
    return { ws, wrapper };
  }

  it('saves a dirty untitled tab into the default workspace and closes it', async () => {
    const { ws, wrapper } = await mountDirtyUntitled();
    expect(wrapper.find('.modal-overlay').exists()).toBe(true);

    await buttonByText(wrapper, '保存').trigger('click');
    await flushPromises();

    expect(vfs.files.get('/ws/Untitled.http')).toBe('### hello');
    // 未命名标签被转换为正式文件标签，不应残留也不应被重复关闭
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0].path).toBe('/ws/Untitled.http');
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    wrapper.unmount();
  });

  it('Esc 等同于「取消」：弹窗关闭，标签页保持打开', async () => {
    const { ws, wrapper } = await mountDirtyUntitled();
    expect(wrapper.find('.modal-overlay').exists()).toBe(true);

    keydown(document.activeElement ?? document.body, 'Escape');
    await flushPromises();
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(ws.tabs).toHaveLength(1);
    expect(ws.tabs[0].path).toBe('untitled-1');
    wrapper.unmount();
  });
});

describe('EditorTabBar context menus', () => {
  it('shows the tab menu on right-clicking a tab', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    const wrapper = mount(EditorTabBar);

    await wrapper.find('.editor-tab').trigger('contextmenu', { clientX: 20, clientY: 10 });
    const menu = wrapper.find('.menu');
    expect(menu.exists()).toBe(true);
    expect(menu.attributes('role')).toBe('menu');
    const labels = menu.findAll('.menu-item').map((b) => b.text());
    expect(labels).toEqual(['保存', '另存为…', '关闭', '关闭全部', '关闭其他', '打开所在位置']);
  });

  it('shows the bar menu on right-clicking the blank area', async () => {
    const ws = useWorkspaceStore();
    const wrapper = mount(EditorTabBar);

    await wrapper.find('.bar-blank').trigger('contextmenu', { clientX: 200, clientY: 10 });
    const menu = wrapper.find('.menu');
    expect(menu.exists()).toBe(true);
    expect(menu.findAll('.menu-item').map((b) => b.text())).toEqual(['新建标签页', '标签页设置…']);
    expect(ws).toBeDefined();
  });

  it('closes all tabs via the tab context menu', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await ws.openFile('/ws/b.http', 'b.http', '### b');
    const wrapper = mount(EditorTabBar);

    await wrapper.find('.editor-tab').trigger('contextmenu', { clientX: 20, clientY: 10 });
    const items = wrapper.findAll('.menu .menu-item');
    // 「关闭全部」
    await items[3].trigger('click');
    await flushPromises();
    expect(ws.tabs).toHaveLength(0);
  });

  it('Esc closes the open menu; pressing elsewhere in the document closes it too', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    const wrapper = mount(EditorTabBar, { attachTo: document.body });

    await wrapper.find('.editor-tab').trigger('contextmenu', { clientX: 20, clientY: 10 });
    expect(wrapper.find('.menu').exists()).toBe(true);
    keydown(document, 'Escape');
    await nextTick();
    expect(wrapper.find('.menu').exists()).toBe(false);

    await wrapper.find('.bar-blank').trigger('contextmenu', { clientX: 200, clientY: 10 });
    expect(wrapper.find('.menu').exists()).toBe(true);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('.menu').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens the tab menu from the keyboard and moves focus into it', async () => {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    const wrapper = mount(EditorTabBar, { attachTo: document.body });
    const tab = wrapper.find('.tab-select').element as HTMLElement;
    tab.focus();

    // 菜单键（或 Shift+F10）
    const event = keydown(tab, 'ContextMenu');
    expect(event.defaultPrevented).toBe(true);
    await flushPromises();
    const first = wrapper.find('.menu .menu-item').element as HTMLElement;
    expect(document.activeElement).toBe(first);

    keydown(first, 'Escape');
    await flushPromises();
    expect(wrapper.find('.menu').exists()).toBe(false);
    expect(document.activeElement).toBe(tab);
    wrapper.unmount();
  });
});

describe('EditorTabBar keyboard access', () => {
  async function mountWithTabs() {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    await ws.openFile('/ws/b.http', 'b.http', '### b');
    await ws.openFile('/ws/c.http', 'c.http', '### c');
    const wrapper = mount(EditorTabBar, { attachTo: document.body });
    return { ws, wrapper };
  }

  it('tabs have tab semantics with a single tab stop on the active tab', async () => {
    const { wrapper } = await mountWithTabs();
    const tabs = wrapper.findAll('.tab-select');
    expect(wrapper.find('[role="tablist"]').exists()).toBe(true);
    expect(tabs.map((t) => t.attributes('aria-selected'))).toEqual(['false', 'false', 'true']);
    expect(tabs.map((t) => t.attributes('tabindex'))).toEqual(['-1', '-1', '0']);
    wrapper.unmount();
  });

  it('arrow keys move focus without switching, Enter switches', async () => {
    const { ws, wrapper } = await mountWithTabs();
    const tabs = wrapper.findAll('.tab-select');
    const [a, b, c] = tabs.map((t) => t.element as HTMLElement);
    c.focus();

    keydown(document.activeElement!, 'ArrowLeft');
    expect(document.activeElement).toBe(b);
    expect(ws.activeTabPath).toBe('/ws/c.http');

    // Tab 键落点跟着键盘焦点走
    await nextTick();
    expect(tabs.map((t) => t.attributes('tabindex'))).toEqual(['-1', '0', '-1']);

    keydown(document.activeElement!, 'Enter');
    expect(ws.activeTabPath).toBe('/ws/b.http');

    keydown(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(a);
    keydown(document.activeElement!, 'End');
    expect(document.activeElement).toBe(c);
    // 首尾不循环
    keydown(document.activeElement!, 'ArrowRight');
    expect(document.activeElement).toBe(c);
    wrapper.unmount();
  });

  it('空格键也能切换标签页，且不会滚动标签栏', async () => {
    const { ws, wrapper } = await mountWithTabs();
    const b = wrapper.findAll('.tab-select')[1]!.element as HTMLElement;
    b.focus();
    expect(keydown(document.activeElement!, ' ').defaultPrevented).toBe(true);
    expect(ws.activeTabPath).toBe('/ws/b.http');
    wrapper.unmount();
  });

  it('Delete closes the focused tab and moves focus to its neighbour', async () => {
    const { ws, wrapper } = await mountWithTabs();
    const tabs = wrapper.findAll('.tab-select');
    (tabs[1]!.element as HTMLElement).focus();

    keydown(document.activeElement!, 'Delete');
    await flushPromises();
    expect(ws.tabs.map((t) => t.path)).toEqual(['/ws/a.http', '/ws/c.http']);
    expect(document.activeElement).toBe(wrapper.findAll('.tab-select')[1]!.element);
    wrapper.unmount();
  });

  it('每个关闭按钮都有说明其作用的无障碍名称', async () => {
    const { wrapper } = await mountWithTabs();
    for (const button of wrapper.findAll('.tab-close')) {
      expect(button.attributes('aria-label')).toMatch(/^关闭 /);
    }
    wrapper.unmount();
  });
});

describe('EditorTabBar environment tab', () => {
  /** 文件标签页 + 环境变量页，停在水文件上 */
  async function openFileAndEnvironment() {
    const ws = useWorkspaceStore();
    await ws.openFile('/ws/a.http', 'a.http', '### a');
    ws.openEnvironment();
    return ws;
  }

  const envTab = (wrapper: ReturnType<typeof mount>) =>
    wrapper.findAll('.editor-tab').find((t) => t.find('.tab-select').attributes('title') === '环境变量')!;

  it('shows the environment tab as a tool page and closes it without asking to save', async () => {
    const ws = await openFileAndEnvironment();
    const wrapper = mount(EditorTabBar);

    const tab = envTab(wrapper);
    expect(tab.text()).toContain('环境变量');
    expect(tab.find('.tab-select').attributes('aria-selected')).toBe('true');
    expect(tab.find('.tab-dirty').exists()).toBe(false);

    await tab.find('.tab-close').trigger('click');
    await flushPromises();
    expect(ws.getTab('__environment__')).toBeUndefined();
    // 没有弹出「未保存的更改」
    expect(document.querySelector('.modal')).toBeNull();
    expect(ws.activeTabPath).toBe('/ws/a.http');
  });

  it('right-clicking the environment tab offers only close actions (no save / save as / reveal)', async () => {
    await openFileAndEnvironment();
    const wrapper = mount(EditorTabBar);

    await envTab(wrapper).trigger('contextmenu', { clientX: 20, clientY: 10 });
    expect(wrapper.findAll('.menu .menu-item').map((b) => b.text())).toEqual(['关闭', '关闭全部', '关闭其他']);
  });

  it('「关闭全部」closes the file but keeps the environment tab, like the settings tab', async () => {
    const ws = await openFileAndEnvironment();
    const wrapper = mount(EditorTabBar);

    await wrapper.find('.editor-tab .tab-select').trigger('contextmenu', { clientX: 20, clientY: 10 });
    await buttonByText(wrapper, '关闭全部').trigger('click');
    await flushPromises();

    expect(ws.getTab('/ws/a.http')).toBeUndefined();
    expect(ws.getTab('__environment__')).toBeDefined();
  });
});
