import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import MenuHost from '../test/fixtures/MenuHost.vue';
import type { MenuAnchor } from './useContextMenu';

type Exposed = {
  open: (anchor: MenuAnchor, data: { id: number }, opts?: { focus?: boolean }) => Promise<void>;
  close: () => void;
  isOpen: boolean;
  data: { id: number } | undefined;
};

let wrapper: VueWrapper<any>;
let host: Exposed;
let closed: () => void;

/**
 * happy-dom 没有布局引擎：用元素上的 data-x / data-y / data-w / data-h 顶替 getBoundingClientRect，
 * 测试借此控制菜单与锚点元素的「实测尺寸」。
 */
function fakeRect(this: Element): DOMRect {
  const num = (name: string) => Number(this.getAttribute(name) ?? 0);
  const x = num('data-x');
  const y = num('data-y');
  const width = num('data-w');
  const height = num('data-h');
  return {
    x, y, width, height,
    left: x, top: y, right: x + width, bottom: y + height,
    toJSON: () => ({}),
  } as DOMRect;
}

async function openMenu(x: number, y: number, focus = false) {
  await host.open({ kind: 'point', x, y }, { id: 7 }, { focus });
}

function menuStyle(): Record<string, string> {
  const style = wrapper.find('.menu').attributes('style') ?? '';
  return Object.fromEntries(
    style.split(';').filter(Boolean).map((part) => {
      const [key, value] = part.split(':');
      return [key.trim(), value.trim()];
    }),
  );
}

function keydown(target: EventTarget, key: string, shiftKey = false) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
}

describe('useContextMenu', () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };

  beforeEach(async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(fakeRect);
    window.innerWidth = 800;
    window.innerHeight = 600;
    closed = vi.fn();
    wrapper = mount(MenuHost, { attachTo: document.body, props: { onClosed: closed } });
    host = wrapper.vm as Exposed;
    await nextTick();
  });

  afterEach(() => {
    // 个别用例自己卸载了宿主，这里只卸载还挂着的
    if (wrapper.element.isConnected) wrapper.unmount();
    vi.restoreAllMocks();
    window.innerWidth = viewport.width;
    window.innerHeight = viewport.height;
  });

  it('按坐标打开：菜单落在鼠标位置，带出数据， role 为 menu', async () => {
    await openMenu(20, 30);
    expect(host.isOpen).toBe(true);
    const menu = wrapper.find('.menu');
    expect(menu.exists()).toBe(true);
    expect(menu.attributes('role')).toBe('menu');
    expect(menu.attributes('data-id')).toBe('7');
    expect(menuStyle()).toMatchObject({ left: '20px', top: '30px' });
    expect(host.data).toEqual({ id: 7 });
  });

  it('菜单超出视口时按实测尺寸钳制回窗口内', async () => {
    await openMenu(790, 590);
    // 800 - 190（宽）- 4（边距）= 606；600 - 230（高）- 4 = 366
    expect(menuStyle()).toMatchObject({ left: '606px', top: '366px' });
  });

  it('负坐标不超出左上角', async () => {
    await openMenu(-50, -20);
    expect(menuStyle()).toMatchObject({ left: '4px', top: '4px' });
  });

  it('锚定元素正下方打开并右对齐', async () => {
    await wrapper.find('#trigger').trigger('click');
    // 触发元素 right = 500 + 36 = 536 → left = 536 - 190 = 346；bottom = 36 → top = 36 + 4
    expect(host.isOpen).toBe(true);
    expect(menuStyle()).toMatchObject({ left: '346px', top: '40px' });
  });

  it('锚定元素贴着窗口右下角时，下拉菜单同样钳制回窗口内', async () => {
    wrapper.find('#trigger').element.setAttribute('data-x', '764');
    wrapper.find('#trigger').element.setAttribute('data-y', '580');
    await wrapper.find('#trigger').trigger('click');
    // right = 800、bottom = 616 都贴边 / 出界 → 钳到 800 - 190 - 4 与 600 - 230 - 4
    expect(menuStyle()).toMatchObject({ left: '606px', top: '366px' });
  });

  it('点菜单外部关闭，点菜单内部保持打开', async () => {
    await openMenu(20, 30);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(host.isOpen).toBe(false);

    await openMenu(20, 30);
    await wrapper.find('#item-first').trigger('mousedown');
    expect(host.isOpen).toBe(true);
  });

  it('下拉触发元素上的按下不算「外部」，再次点击可收起', async () => {
    const trigger = wrapper.find('#trigger');
    await trigger.trigger('click');
    expect(host.isOpen).toBe(true);
    await trigger.trigger('mousedown');
    expect(host.isOpen).toBe(true);
    await trigger.trigger('click');
    expect(host.isOpen).toBe(false);
  });

  it('Esc 关闭，且不把事件继续传给后面的处理', async () => {
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    await openMenu(20, 30);
    keydown(document.body, 'Escape');
    expect(host.isOpen).toBe(false);
    expect(behind).not.toHaveBeenCalled();
    document.removeEventListener('keydown', behind);
  });

  it('在菜单上右键不会把事件漏给外层容器', async () => {
    const outer = vi.fn();
    wrapper.element.addEventListener('contextmenu', outer);
    await openMenu(20, 30);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    wrapper.find('.menu').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
  });

  it('滚动、窗口缩放、窗口失焦都会关闭菜单', async () => {
    await openMenu(20, 30);
    document.body.dispatchEvent(new Event('scroll', { bubbles: true }));
    expect(host.isOpen).toBe(false);

    await openMenu(20, 30);
    window.dispatchEvent(new Event('resize'));
    expect(host.isOpen).toBe(false);

    await openMenu(20, 30);
    window.dispatchEvent(new Event('blur'));
    expect(host.isOpen).toBe(false);
  });

  it('onClose 在每次关闭时触发一次，重复关闭不重复触发', async () => {
    await openMenu(20, 30);
    host.close();
    host.close();
    expect(closed).toHaveBeenCalledTimes(1);

    await openMenu(20, 30);
    keydown(document, 'Escape');
    expect(closed).toHaveBeenCalledTimes(2);
  });

  it('鼠标点中菜单项后菜单收起：焦点接回打开前的焦点元素，不随菜单项一起丢掉', async () => {
    const opener = wrapper.find('#open-trigger').element as HTMLElement;
    opener.focus();
    await openMenu(20, 30);
    await flushPromises();
    // 真实浏览器里鼠标按下会让被点的菜单项获得焦点；test-utils 的 trigger 不会，这里手动补上
    (wrapper.find('#item-first').element as HTMLElement).focus();
    host.close();
    await flushPromises();
    expect(host.isOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('鼠标打开、焦点也没落在菜单项上时，收起菜单不改动焦点', async () => {
    await openMenu(20, 30);
    await flushPromises();
    (wrapper.find('#open-trigger').element as HTMLElement).focus();
    host.close();
    await flushPromises();
    expect(host.isOpen).toBe(false);
    expect(document.activeElement).toBe(wrapper.find('#open-trigger').element);
  });

  describe('键盘', () => {
    it('鼠标打开时不改动焦点', async () => {
      (wrapper.find('#open-trigger').element as HTMLElement).focus();
      await openMenu(20, 30);
      await flushPromises();
      expect(document.activeElement).toBe(wrapper.find('#open-trigger').element);
    });

    it('键盘打开时焦点移入第一个可用项，关闭后归还给原焦点元素', async () => {
      const opener = wrapper.find('#open-trigger').element as HTMLElement;
      opener.focus();
      await openMenu(20, 30, true);
      await flushPromises();
      expect(document.activeElement).toBe(wrapper.find('#item-first').element);

      host.close();
      await flushPromises();
      expect(host.isOpen).toBe(false);
      expect(document.activeElement).toBe(opener);
    });

    it('方向键在可用项之间循环，Home / End 跳到首尾', async () => {
      await openMenu(20, 30, true);
      await flushPromises();
      const first = wrapper.find('#item-first').element as HTMLElement;
      const last = wrapper.find('#item-last').element as HTMLElement;

      keydown(document.activeElement!, 'ArrowDown');
      expect(document.activeElement).toBe(last);
      keydown(document.activeElement!, 'ArrowDown');
      expect(document.activeElement).toBe(first);
      keydown(document.activeElement!, 'ArrowUp');
      expect(document.activeElement).toBe(last);
      keydown(document.activeElement!, 'Home');
      expect(document.activeElement).toBe(first);
      keydown(document.activeElement!, 'End');
      expect(document.activeElement).toBe(last);
    });

    it('Tab 关闭菜单并把焦点交还给原元素', async () => {
      const opener = wrapper.find('#open-trigger').element as HTMLElement;
      opener.focus();
      await openMenu(20, 30, true);
      await flushPromises();
      keydown(document.activeElement!, 'Tab');
      await flushPromises();
      expect(host.isOpen).toBe(false);
      expect(document.activeElement).toBe(opener);
    });
  });

  it('组件卸载时关闭菜单并撤掉全部监听', async () => {
    await openMenu(20, 30);
    wrapper.unmount();
    keydown(document, 'Escape');
    window.dispatchEvent(new Event('resize'));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.menu')).toBeNull();
  });
});
