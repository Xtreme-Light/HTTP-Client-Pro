import { describe, it, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import RequestPanel from './RequestPanel.vue';
import { useRequestsStore, type StartRunMeta } from '../stores/requests';

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
});

function mountWithRuns(meta: StartRunMeta, response: Record<string, unknown>) {
  const store = useRequestsStore();
  const { requestId, runId } = store.startRun(meta);
  store.finishOk(requestId, runId, response as never);
  return mount(RequestPanel);
}

describe('RequestPanel — 响应脚本测试标记', () => {
  // 回归：后端开始返回 client.test 的结果后，面板以前没有任何体现
  it('shows a failed count when a handler test fails', () => {
    const wrapper = mountWithRuns(
      { identityKey: 'k', name: 'login', method: 'GET', target: 'http://a/1', filePath: null, source: '' },
      {
        status: 200,
        headers: {},
        body: '',
        elapsed_ms: 1,
        url: 'http://a/1',
        script: { tests: [{ name: 'ok', passed: true }, { name: 'bad', passed: false, message: 'boom' }] },
      },
    );
    const chip = wrapper.find('.test-chip');
    expect(chip.exists()).toBe(true);
    expect(chip.classes()).toContain('failed');
    expect(chip.text()).toBe('✕ 1');
    expect(chip.attributes('title')).toContain('1 个通过，1 个失败');
  });

  it('shows a passed count when every handler test passes', () => {
    const wrapper = mountWithRuns(
      { identityKey: 'k', name: null, method: 'GET', target: 'http://a/1', filePath: null, source: '' },
      {
        status: 200,
        headers: {},
        body: '',
        elapsed_ms: 1,
        url: 'http://a/1',
        script: { tests: [{ name: 'a', passed: true }, { name: 'b', passed: true }] },
      },
    );
    const chip = wrapper.find('.test-chip');
    expect(chip.text()).toBe('✓ 2');
    expect(chip.classes()).not.toContain('failed');
  });

  it('shows no chip for a request without handler tests', () => {
    const wrapper = mountWithRuns(
      { identityKey: 'k', name: null, method: 'GET', target: 'http://a/1', filePath: null, source: '' },
      { status: 200, headers: {}, body: '', elapsed_ms: 1, url: 'http://a/1' },
    );
    expect(wrapper.find('.test-chip').exists()).toBe(false);
  });
});
