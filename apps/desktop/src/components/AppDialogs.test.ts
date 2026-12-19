import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import AppDialogs from './AppDialogs.vue';
import {
  currentDialog,
  resetDialogs,
  showAlert,
  showConfirm,
  showPrompt,
} from '../composables/useDialogs';
import { buttonByText, keydown } from '../test/dom';

describe('AppDialogs（应用内对话框的宿主）', () => {
  let wrapper: VueWrapper<any>;

  beforeEach(async () => {
    resetDialogs();
    document.body.innerHTML = '';
    wrapper = mount(AppDialogs, { attachTo: document.body });
    await flushPromises();
  });

  afterEach(() => {
    resetDialogs();
    wrapper.unmount();
  });

  /** 等宿主把当前对话框渲染出来 */
  async function rendered() {
    await flushPromises();
  }

  it('没有请求时不渲染任何内容', () => {
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
  });

  it('alert：标题、正文、下一步建议与唯一的「确定」；焦点落在「确定」上', async () => {
    const done = showAlert('检查更新失败：timeout', { title: '检查更新失败', hint: '请检查网络连接。' });
    await rendered();
    const modal = wrapper.find('.modal');
    expect(modal.attributes('role')).toBe('dialog');
    expect(modal.find('.modal-title').text()).toBe('检查更新失败');
    expect(modal.find('.modal-text').text()).toBe('检查更新失败：timeout');
    expect(modal.find('.field-hint').text()).toBe('请检查网络连接。');
    expect(wrapper.findAll('.modal button').map((b) => b.text())).toEqual(['确定']);
    expect(document.activeElement).toBe(buttonByText(wrapper, '确定').element);

    await buttonByText(wrapper, '确定').trigger('click');
    await done;
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
  });

  it('confirm：「确定」得到 true；Esc 或点遮罩得到 false', async () => {
    const first = showConfirm('要继续吗？', { title: '请确认', confirmText: '继续' });
    await rendered();
    await buttonByText(wrapper, '继续').trigger('click');
    await expect(first).resolves.toBe(true);

    const second = showConfirm('要继续吗？');
    await rendered();
    keydown(document.activeElement ?? document.body, 'Escape');
    await expect(second).resolves.toBe(false);

    const third = showConfirm('要继续吗？');
    await rendered();
    const overlay = wrapper.find('.modal-overlay');
    await overlay.trigger('mousedown');
    await overlay.trigger('mouseup');
    await expect(third).resolves.toBe(false);
  });

  it('破坏性确认：确认按钮用危险样式，默认焦点在「取消」上（回车不会误删）', async () => {
    const result = showConfirm('将删除该文件，删除后无法恢复。', {
      title: '确认删除文件', confirmText: '删除', danger: true,
    });
    await rendered();
    expect(buttonByText(wrapper, '删除').classes()).toContain('btn-danger');
    expect(buttonByText(wrapper, '删除').classes()).not.toContain('btn-primary');
    expect(document.activeElement).toBe(buttonByText(wrapper, '取消').element);

    await buttonByText(wrapper, '取消').trigger('click');
    await expect(result).resolves.toBe(false);
  });

  it('prompt：预填默认值，输入框回车提交输入内容', async () => {
    const result = showPrompt('输入文件的完整路径：', {
      title: '另存为', defaultValue: '/ws/Untitled.http', inputLabel: '保存路径', confirmText: '保存',
    });
    await rendered();
    const input = wrapper.find('#app-dialog-input');
    expect((input.element as HTMLInputElement).value).toBe('/ws/Untitled.http');
    expect(wrapper.find('label[for="app-dialog-input"]').text()).toBe('保存路径');
    expect(document.activeElement).toBe(input.element);

    await input.setValue('/ws/login.http');
    await input.trigger('keyup.enter');
    await expect(result).resolves.toBe('/ws/login.http');
  });

  it('prompt 取消时得到 null', async () => {
    const result = showPrompt('路径？');
    await rendered();
    await buttonByText(wrapper, '取消').trigger('click');
    await expect(result).resolves.toBeNull();
  });

  /** 一个「调用方」按钮：调用前焦点在它身上，对话框关掉后应该回到它 */
  function focusTrigger(): HTMLElement {
    const trigger = document.createElement('button');
    trigger.textContent = '调用方';
    document.body.append(trigger);
    trigger.focus();
    return trigger;
  }

  it('回答后对话框被整个移除：焦点还给调用前聚焦的元素，不掉到 body', async () => {
    const trigger = focusTrigger();
    const done = showAlert('有 2 个文件还没保存。');
    await rendered();
    expect(document.activeElement).toBe(buttonByText(wrapper, '确定').element);

    await buttonByText(wrapper, '确定').trigger('click');
    await done;
    await flushPromises();
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('排队的对话框都回答完：焦点回到最早的那个触发元素，而不是落在已经移除的按钮上', async () => {
    const trigger = focusTrigger();
    const first = showAlert('第一条');
    const second = showConfirm('第二条');
    await rendered();

    await buttonByText(wrapper, '确定').trigger('click');
    await first;
    await flushPromises();
    expect(wrapper.find('.modal-text').text()).toBe('第二条');
    expect(wrapper.find('.modal').element.contains(document.activeElement)).toBe(true);

    keydown(document.activeElement ?? document.body, 'Escape');
    await expect(second).resolves.toBe(false);
    await flushPromises();
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('排队的对话框逐个显示：前一个关掉后，后一个立刻顶上且内容正确', async () => {
    const first = showAlert('第一条', { title: '一' });
    await rendered();
    const second = showConfirm('第二条', { title: '二' });
    await rendered();
    expect(wrapper.find('.modal-title').text()).toBe('一');

    await buttonByText(wrapper, '确定').trigger('click');
    await first;
    expect(currentDialog.value?.title).toBe('二');
    expect(wrapper.find('.modal-text').text()).toBe('第二条');
    expect(wrapper.findAll('.modal button').map((b) => b.text())).toEqual(['取消', '确定']);

    await buttonByText(wrapper, '确定').trigger('click');
    await expect(second).resolves.toBe(true);
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
  });
});
