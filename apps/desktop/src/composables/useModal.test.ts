import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import ModalHost from '../test/fixtures/ModalHost.vue';
import EphemeralModalHost from '../test/fixtures/EphemeralModalHost.vue';
import SecondModal from '../test/fixtures/SecondModal.vue';

type Exposed = { open: boolean; lastFocused: string };

let wrapper: VueWrapper<any>;
let host: Exposed;

async function mountHost(props: Record<string, unknown> = {}) {
  wrapper = mount(ModalHost, { attachTo: document.body, props });
  host = wrapper.vm as Exposed;
  await nextTick();
  (wrapper.find('#open-trigger').element as HTMLElement).focus();
  await wrapper.find('#open-trigger').trigger('click');
  await flushPromises();
  return wrapper.find('.modal');
}

function keydown(target: EventTarget, key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

async function closeViaHost() {
  host.open = false;
  await flushPromises();
}

describe('useModal（经 BaseModal）', () => {
  afterEach(() => {
    if (wrapper?.element.isConnected) wrapper.unmount();
  });

  it('打开后是对话框语义，标题与 aria-labelledby 关联，焦点移入第一个输入框', async () => {
    const modal = await mountHost();
    expect(modal.attributes('role')).toBe('dialog');
    expect(modal.attributes('aria-modal')).toBe('true');
    const title = modal.find('h3');
    expect(title.text()).toBe('测试对话框');
    expect(modal.attributes('aria-labelledby')).toBe(title.attributes('id'));
    expect(document.activeElement).toBe(wrapper.find('#field-first').element);
  });

  it('带 autofocus 的元素优先获得焦点', async () => {
    await mountHost({ autofocus: true });
    expect(document.activeElement).toBe(wrapper.find('#field-last').element);
  });

  it('没有可聚焦元素时焦点落在对话框自身', async () => {
    const modal = await mountHost({ variant: 'bare' });
    expect(document.activeElement).toBe(modal.element);
  });

  it('Esc 发出 close；关闭后焦点归还给打开前的元素', async () => {
    await mountHost();
    keydown(document.activeElement!, 'Escape');
    await flushPromises();
    expect(host.lastFocused).toBe('field-first');
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.find('#open-trigger').element);
  });

  it('Esc 不会同时触发对话框后面的其它处理', async () => {
    await mountHost();
    const behind = vi.fn();
    document.body.addEventListener('keydown', behind);
    keydown(document.activeElement!, 'Escape');
    expect(behind).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', behind);
  });

  // happy-dom 不实现浏览器默认的 Tab 焦点移动，这里只验证对话框自己接管的那几步；
  // 真实的 Tab 顺序由浏览器项目里的 *.browser.test.ts 覆盖
  it('Tab 在对话框首尾循环：首个元素上 Shift+Tab 绕到最后一个，最后一个上 Tab 绕回首个', async () => {
    await mountHost();
    const first = wrapper.find('#field-first').element as HTMLElement;
    const ok = wrapper.find('#btn-ok').element as HTMLElement;

    // #btn-ok 是最后一个可聚焦元素（#btn-disabled 不可用，不在循环里）
    first.focus();
    expect(keydown(first, 'Tab', true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(ok);

    expect(keydown(ok, 'Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  // happy-dom 不实现浏览器默认的 Tab 焦点移动，非首尾处只能验证「不拦截」；
  // 真实的 Tab 顺序由浏览器项目里的 *.browser.test.ts 覆盖
  it('首尾之外的 Tab 与 Shift+Tab 不拦截，交给浏览器按顺序移动', async () => {
    await mountHost();
    const first = wrapper.find('#field-first').element as HTMLElement;
    const lastInput = wrapper.find('#field-last').element as HTMLElement;
    const ok = wrapper.find('#btn-ok').element as HTMLElement;

    first.focus();
    expect(keydown(first, 'Tab').defaultPrevented).toBe(false);
    lastInput.focus();
    expect(keydown(lastInput, 'Tab').defaultPrevented).toBe(false);
    expect(keydown(lastInput, 'Tab', true).defaultPrevented).toBe(false);
    ok.focus();
    expect(keydown(ok, 'Tab', true).defaultPrevented).toBe(false);
  });

  it('焦点跑到对话框之外时，Tab 把它拉回来', async () => {
    await mountHost();
    (wrapper.find('#open-trigger').element as HTMLElement).focus();
    keydown(document.activeElement!, 'Tab');
    expect(document.activeElement).toBe(wrapper.find('#field-first').element);
  });

  it('在遮罩上按下并松开才关闭；从对话框内拖到遮罩上松开不关闭', async () => {
    await mountHost();
    const overlay = wrapper.find('.modal-overlay');

    await overlay.trigger('mousedown');
    await overlay.trigger('mouseup');
    await flushPromises();
    expect(host.open).toBe(false);

    await wrapper.find('#open-trigger').trigger('click');
    await flushPromises();
    await wrapper.find('.modal').trigger('mousedown');
    await overlay.trigger('mouseup');
    await flushPromises();
    expect(host.open).toBe(true);

    await overlay.trigger('mousedown');
    await wrapper.find('.modal').trigger('mouseup');
    await flushPromises();
    expect(host.open).toBe(true);
  });

  it('closeOnBackdrop 为 false 时点遮罩不关闭', async () => {
    await mountHost({ closeOnBackdrop: false });
    const overlay = wrapper.find('.modal-overlay');
    await overlay.trigger('mousedown');
    await overlay.trigger('mouseup');
    await flushPromises();
    expect(host.open).toBe(true);
  });

  it('外部把 open 置回 false 时不触发 close 事件，焦点仍归还', async () => {
    await mountHost();
    host.lastFocused = 'untouched';
    await closeViaHost();
    expect(host.lastFocused).toBe('untouched');
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.find('#open-trigger').element);
  });

  it('开着的时候焦点掉了（比如被聚焦的按钮变成禁用）：拉回对话框里', async () => {
    await mountHost();
    const ok = wrapper.find('#btn-ok').element as HTMLButtonElement;
    ok.focus();
    // 浏览器对「被聚焦的元素变成禁用」的处理：丢出焦点并发出 focusout
    ok.disabled = true;
    ok.blur();
    expect(document.activeElement).toBe(document.body);
    ok.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await Promise.resolve();
    expect(document.activeElement).toBe(wrapper.find('#field-first').element);
  });

  it('焦点被有意挪到对话框之外的具体元素上时不抢回来（留给 Tab 焦点圈处理）', async () => {
    await mountHost();
    const trigger = wrapper.find('#open-trigger').element as HTMLElement;
    trigger.focus();
    trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await Promise.resolve();
    expect(document.activeElement).toBe(trigger);
  });

  it('焦点只是从对话框里的一个元素挪到另一个元素时不插手', async () => {
    await mountHost();
    const first = wrapper.find('#field-first').element as HTMLElement;
    first.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    (wrapper.find('#field-last').element as HTMLElement).focus();
    await Promise.resolve();
    expect(document.activeElement).toBe(wrapper.find('#field-last').element);
  });

  it('被 v-if 整个移除的对话框（open 一直是 true）：移除前仍把焦点还给触发元素', async () => {
    wrapper = mount(EphemeralModalHost, { attachTo: document.body });
    const trigger = wrapper.find('#open-trigger').element as HTMLElement;
    trigger.focus();
    await wrapper.find('#open-trigger').trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.find('#field-first').element);

    await wrapper.find('#btn-ok').trigger('click');
    await flushPromises();
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger);

    // Esc 这条路（经 @close 把 v-if 置回 false）也一样
    await wrapper.find('#open-trigger').trigger('click');
    await flushPromises();
    keydown(document.activeElement!, 'Escape');
    await flushPromises();
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('对话框关闭后 Esc 不再触发 close；卸载后不残留监听', async () => {
    await mountHost();
    await closeViaHost();
    host.lastFocused = 'untouched';
    keydown(document.body, 'Escape');
    await flushPromises();
    expect(host.lastFocused).toBe('untouched');

    await wrapper.find('#open-trigger').trigger('click');
    await flushPromises();
    wrapper.unmount();
    host.lastFocused = 'untouched';
    keydown(document.body, 'Escape');
    expect(host.lastFocused).toBe('untouched');
  });
});

describe('多个对话框叠在一起', () => {
  it('一次 Esc 只关最上层的对话框；关掉后下面那个重新把守焦点', async () => {
    const lower = await mountHost();
    const upper = mount(SecondModal, { attachTo: document.body });
    // 真实浏览器里点击按钮会先让它获得焦点；test-utils 的 trigger 不会，这里手动补上
    const trigger = upper.find('#open-second').element as HTMLElement;
    trigger.focus();
    await upper.find('#open-second').trigger('click');
    await flushPromises();
    expect(upper.emitted('close')).toBeUndefined();
    expect(document.activeElement).toBe(upper.find('#second-ok').element);

    keydown(document.activeElement!, 'Escape');
    await flushPromises();
    expect(upper.emitted('close')).toHaveLength(1);
    expect(upper.find('.modal-overlay').exists()).toBe(false);
    expect(host.open).toBe(true);
    // 上层关闭时把焦点还给它的触发按钮（在下层对话框之外）
    expect(document.activeElement).toBe(trigger);

    // 下层对话框重新成为最上层：焦点跑到外面时 Tab 会把它拉回来
    expect(keydown(trigger, 'Tab').defaultPrevented).toBe(true);
    expect(lower.element.contains(document.activeElement)).toBe(true);

    keydown(document.activeElement!, 'Escape');
    await flushPromises();
    expect(host.open).toBe(false);
    upper.unmount();
  });
});
