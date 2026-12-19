import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import EditorPane from './EditorPane.vue';
import { useRequestStore } from '../stores/request';
import { useEnvironmentStore } from '../stores/environment';

/** 执行走 useRunCurrent；这里只观察「触发了哪一次执行」 */
const runMock = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock('../composables/useRunCurrent', () => ({
  setSourceFlusher: vi.fn(),
  useRunCurrent: () => ({ run: runMock.run }),
}));

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
});

/** 挂载编辑器（需要挂在文档上，CodeMirror 才会计算可视范围），用完卸载 */
async function mountEditor() {
  const wrapper = mount(EditorPane, { attachTo: document.body });
  await until(() => wrapper.findAll('.cm-line').length > 0);
  return wrapper;
}

/** CodeMirror 在测量周期之后才把装饰画到 DOM 上 — 轮询等待，超时则原样返回让断言说话 */
async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!condition() && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await nextTick();
}

describe('EditorPane — {{var}} 装饰跟随环境变量', () => {
  // 回归：装饰插件只在文档 / 视口变化时重建，环境变量增删改后波浪线一直停在旧状态
  it('re-marks a variable once it gets a value', async () => {
    const requestStore = useRequestStore();
    requestStore.setSource('GET http://{{token}}/x\n');
    const envStore = useEnvironmentStore();
    const wrapper = await mountEditor();

    expect(wrapper.find('.cm-var-undefined').exists()).toBe(true);
    expect(wrapper.find('.cm-var-defined').exists()).toBe(false);

    envStore.setVar('token', 'abc');
    await until(() => wrapper.find('.cm-var-defined').exists());

    expect(wrapper.find('.cm-var-defined').exists()).toBe(true);
    expect(wrapper.find('.cm-var-undefined').exists()).toBe(false);
    wrapper.unmount();
  });

  it('follows the selected environment', async () => {
    const requestStore = useRequestStore();
    requestStore.setSource('GET http://{{token}}/x\n');
    const envStore = useEnvironmentStore();
    envStore.addEnv('prod');
    envStore.setCurrent('prod');
    envStore.setVar('token', 'prod-token');
    envStore.setCurrent('dev');
    const wrapper = await mountEditor();

    expect(wrapper.find('.cm-var-undefined').exists()).toBe(true);

    envStore.setCurrent('prod');
    await until(() => wrapper.find('.cm-var-defined').exists());

    expect(wrapper.find('.cm-var-defined').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('EditorPane — 行内运行按钮', () => {
  beforeEach(() => {
    runMock.run.mockReset();
  });

  it('带按钮语义与说明文字；点击和 Enter / 空格都触发对应请求块的执行', async () => {
    useRequestStore().setSource('### first\nGET http://a/1\n\n### second\nGET http://a/2\n');
    const wrapper = await mountEditor();
    await until(() => wrapper.findAll('.cm-run-btn').length > 0);

    const buttons = wrapper.findAll('.cm-run-btn');
    // 不进 Tab 顺序：否则每个请求块都会多一个停靠点；键盘用户走运行快捷键
    expect(buttons.map((b) => b.attributes('role'))).toEqual(['button', 'button']);
    expect(buttons.every((b) => b.attributes('tabindex') === '-1')).toBe(true);
    expect(buttons.every((b) => b.attributes('aria-label') === '运行此请求')).toBe(true);

    buttons[0]!.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(runMock.run).toHaveBeenLastCalledWith(0);
    buttons[1]!.element.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(runMock.run).toHaveBeenLastCalledWith(1);
    await buttons[1]!.trigger('click');
    expect(runMock.run).toHaveBeenCalledTimes(3);
    expect(runMock.run).toHaveBeenLastCalledWith(1);
    wrapper.unmount();
  });
});
