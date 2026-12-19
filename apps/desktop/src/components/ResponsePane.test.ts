import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useRequestsStore } from '../stores/requests';
import { keydown } from '../test/dom';
import ResponsePane from './ResponsePane.vue';

/** happy-dom 未实现 scrollIntoView — 滚动定位逻辑用桩替代 */
beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  vi.stubGlobal('scrollIntoView', undefined);
  Element.prototype.scrollIntoView = vi.fn();
});

/** 写入一条已完成的请求记录，使面板进入成功态（Console / Request 页签可用） */
function seedDoneRun() {
  const store = useRequestsStore();
  const { requestId, runId } = store.startRun({
    identityKey: '/ws/a.http::A',
    name: 'A',
    method: 'GET',
    target: 'http://x.test/api',
    filePath: '/ws/a.http',
    source: 'GET http://x.test/api\nAuthorization: token-xyz\n',
  });
  store.finishOk(requestId, runId, {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: '{"token": "abc-token-1", "token2": "abc-token-2"}',
    elapsed_ms: 12,
    url: 'http://x.test/api',
  });
  return store;
}

function mountPane() {
  return mount(ResponsePane);
}

async function openFind(wrapper: ReturnType<typeof mountPane>) {
  window.dispatchEvent(new Event('shortcut:response-find'));
  await nextTick();
  await nextTick();
  return wrapper.find('input.find-input');
}

describe('ResponsePane 页签内查找', () => {
  it('查找快捷键打开查找栏；输入关键词高亮命中并显示计数', async () => {
    seedDoneRun();
    const wrapper = mountPane();

    const input = await openFind(wrapper);
    expect(wrapper.find('.find-bar').exists()).toBe(true);
    expect(input.exists()).toBe(true);

    await input.setValue('token');
    // 仅统计当前页签的 viewer（两个 viewer 都在 DOM 中，v-show 切换可见性）
    const hits = wrapper.find('.console-viewer').findAll('.search-hit');
    // body 中 token 出现 4 次：token / token-1 / token2 / token-2
    expect(hits.length).toBe(4);
    expect(hits[0].classes()).toContain('current');
    expect(wrapper.find('.find-count').text()).toBe('1/4');
    // 命中文本即关键词本身
    expect(hits[0].text()).toBe('token');

    wrapper.unmount();
  });

  it('Enter 下一个 / Shift+Enter 上一个，循环跳转', async () => {
    seedDoneRun();
    const wrapper = mountPane();
    const input = await openFind(wrapper);
    await input.setValue('token');

    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.find('.find-count').text()).toBe('2/4');

    // 再按 3 次共 4 次 → 循环回到第 1 个
    await input.trigger('keydown', { key: 'Enter' });
    await input.trigger('keydown', { key: 'Enter' });
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.find('.find-count').text()).toBe('1/4');

    // Shift+Enter 从第 1 个循环到第 4 个
    await input.trigger('keydown', { key: 'Enter', shiftKey: true });
    expect(wrapper.find('.find-count').text()).toBe('4/4');

    wrapper.unmount();
  });

  it('Escape 关闭查找栏并清除关键词', async () => {
    seedDoneRun();
    const wrapper = mountPane();
    const input = await openFind(wrapper);
    await input.setValue('token');
    expect(wrapper.find('.console-viewer').findAll('.search-hit').length).toBe(4);

    await input.trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('.find-bar').exists()).toBe(false);
    // 关闭后清除关键词 — 重新打开不残留命中
    const reopened = await openFind(wrapper);
    expect(reopened.exists()).toBe(true);
    expect((reopened.element as HTMLInputElement).value).toBe('');
    expect(wrapper.findAll('.search-hit').length).toBe(0);

    wrapper.unmount();
  });

  it('Request 页签查找作用于请求源码快照', async () => {
    seedDoneRun();
    const wrapper = mountPane();

    await wrapper.findAll('.tab').find((t) => t.text() === 'Request')!.trigger('click');
    const input = await openFind(wrapper);
    await input.setValue('token');
    // source 中 Authorization 头含一处 token
    expect(wrapper.find('.request-viewer').findAll('.search-hit').length).toBe(1);
    // 查找不改写内容 — 原文完整保留
    expect(wrapper.find('.request-viewer').text()).toContain('Authorization: token-xyz');

    wrapper.unmount();
  });

  it('无命中时计数为 0/0，不渲染高亮', async () => {
    seedDoneRun();
    const wrapper = mountPane();
    const input = await openFind(wrapper);
    await input.setValue('zzz-not-found');
    expect(wrapper.find('.find-count').text()).toBe('0/0');
    expect(wrapper.findAll('.search-hit').length).toBe(0);

    wrapper.unmount();
  });
});

describe('ResponsePane 页签与状态视图', () => {
  function mountAttached() {
    return mount(ResponsePane, { attachTo: document.body });
  }

  it('空闲态说明如何执行请求，不渲染页签', () => {
    const wrapper = mountAttached();
    expect(wrapper.find('.state.idle').text()).toContain('执行请求');
    expect(wrapper.find('[role="tab"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('执行中显示加载指示', () => {
    useRequestsStore().startRun({
      identityKey: '/ws/a.http::A', name: 'A', method: 'GET', target: 'http://x.test/api', filePath: null, source: '',
    });
    const wrapper = mountAttached();
    expect(wrapper.find('.state.loading .spinner').exists()).toBe(true);
    wrapper.unmount();
  });

  it('失败态显示错误信息', () => {
    const store = useRequestsStore();
    const { requestId, runId } = store.startRun({
      identityKey: '/ws/a.http::A', name: 'A', method: 'GET', target: 'http://x.test/api', filePath: null, source: '',
    });
    store.finishError(requestId, runId, '连接被拒绝');
    const wrapper = mountAttached();
    expect(wrapper.find('.state.error').text()).toContain('连接被拒绝');
    wrapper.unmount();
  });

  it('Console / Request 是带选中语义的页签，默认停在 Console', () => {
    seedDoneRun();
    const wrapper = mountAttached();
    expect(wrapper.find('[role="tablist"]').exists()).toBe(true);
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((t) => t.text().trim())).toEqual(['Console', 'Request']);
    expect(tabs.map((t) => t.attributes('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs.map((t) => t.attributes('tabindex'))).toEqual(['0', '-1']);
    wrapper.unmount();
  });

  it('← → 在两个页签之间切换并把焦点带过去，Home / End 直达首尾', async () => {
    seedDoneRun();
    const wrapper = mountAttached();
    const consoleTab = wrapper.findAll('[role="tab"]')[0]!.element as HTMLElement;
    consoleTab.focus();

    const event = keydown(consoleTab, 'ArrowRight');
    expect(event.defaultPrevented).toBe(true);
    await nextTick();
    const requestTab = wrapper.findAll('[role="tab"]')[1]!.element as HTMLElement;
    expect(document.activeElement).toBe(requestTab);
    expect(wrapper.findAll('[role="tab"]').map((t) => t.attributes('aria-selected'))).toEqual(['false', 'true']);

    keydown(requestTab, 'Home');
    await nextTick();
    expect(document.activeElement).toBe(consoleTab);
    keydown(consoleTab, 'End');
    await nextTick();
    expect(document.activeElement).toBe(requestTab);
    wrapper.unmount();
  });

  it('查找栏的三个按钮都有无障碍名称，关闭按钮收起查找栏', async () => {
    seedDoneRun();
    const wrapper = mountAttached();
    await openFind(wrapper);
    const buttons = wrapper.findAll('.find-bar button');
    expect(buttons.map((b) => b.attributes('aria-label'))).toEqual(['上一个匹配', '下一个匹配', '关闭查找']);
    await buttons[2]!.trigger('click');
    expect(wrapper.find('.find-bar').exists()).toBe(false);
    wrapper.unmount();
  });
});
