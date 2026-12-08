import { describe, it, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import EditorPane from './EditorPane.vue';
import { useRequestStore } from '../stores/request';
import { useEnvironmentStore } from '../stores/environment';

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
