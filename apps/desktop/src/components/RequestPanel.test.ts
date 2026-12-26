import { describe, it, expect, beforeEach, vi } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { settle } from '../test/mount';
import RequestPanel from './RequestPanel.vue';
import { useRequestsStore, type StartRunMeta } from '../stores/requests';
import { buttonByText, keydown } from '../test/dom';
import { stubClipboard } from '../test/clipboard';
import { clickDialogButton, currentModal, mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { currentDialog } from '../composables/useDialogs';

/** 执行与并行询问都走 useRunCurrent；这里只留下测试需要观察的两个出口 */
const runMocks = vi.hoisted(() => ({
  parallelHandler: null as null | ((p: { message: string; resolve: (allow: boolean) => void }) => void),
  rerun: vi.fn(),
}));

vi.mock('../composables/useRunCurrent', () => ({
  setParallelConfirmHandler: (handler: typeof runMocks.parallelHandler) => { runMocks.parallelHandler = handler; },
  useRunCurrent: () => ({ rerun: runMocks.rerun }),
}));

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  document.body.innerHTML = '';
  runMocks.rerun.mockReset();
});

afterEach(() => {
  unmountDialogHost();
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

describe('RequestPanel — 交互', () => {
  const response = (i: number) =>
    ({ status: 200, headers: {}, body: '', elapsed_ms: 5, url: `http://a/${i}` }) as never;

  /** 登记并完成 n 个请求，返回 requestId 列表 */
  function seed(n: number): string[] {
    const store = useRequestsStore();
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const { requestId, runId } = store.startRun({
        identityKey: `k${i}`,
        name: `req ${i}`,
        method: i === 0 ? 'GET' : 'POST',
        target: `http://a/${i}`,
        filePath: null,
        source: `### req ${i}\nGET http://a/${i}`,
      });
      store.finishOk(requestId, runId, response(i));
      ids.push(requestId);
    }
    return ids;
  }

  function mountPanel() {
    const wrapper = mount(RequestPanel, { attachTo: document.body });
    return wrapper;
  }

  it('空状态说明该怎么做；有请求后显示中文标题与「清空」', () => {
    const empty = mountPanel();
    expect(empty.find('.empty-state').text()).toContain('尚无请求');
    expect(empty.find('.panel-title').text()).toBe('请求集合');
    expect(empty.find('.clear-btn').exists()).toBe(false);

    seed(1);
    const filled = mountPanel();
    expect(filled.find('.empty-state').exists()).toBe(false);
    expect(buttonByText(filled, '清空')).toBeTruthy();
    empty.unmount();
    filled.unmount();
  });

  /** 按显示名称找请求行（面板内条目顺序由数据层决定） */
  function rowNamed(wrapper: ReturnType<typeof mountPanel>, name: string) {
    const row = wrapper.findAll('.item-main').find((r) => r.find('.item-name').text() === name);
    if (!row) throw new Error(`找不到请求行：${name}`);
    return row;
  }

  it('行可以只用键盘选中：Enter 或空格，选中后出现操作栏', async () => {
    const [first, second] = seed(2);
    const store = useRequestsStore();
    const wrapper = mountPanel();
    // 没有手动选择时默认选中一个请求
    expect(wrapper.findAll('.item-main[aria-current="true"]')).toHaveLength(1);

    (rowNamed(wrapper, 'req 1').element as HTMLElement).focus();
    expect(keydown(document.activeElement!, ' ').defaultPrevented).toBe(true);
    expect(store.selectedRequestId).toBe(second);
    await nextTick();
    expect(rowNamed(wrapper, 'req 1').attributes('aria-current')).toBe('true');
    // 再点一次已选中的行不会取消选中，所以用 aria-current（「当前项」）而不是 aria-pressed（承诺会切换的开关）
    expect(rowNamed(wrapper, 'req 0').attributes('aria-current')).toBeUndefined();
    expect(wrapper.find('.action-bar').exists()).toBe(true);

    keydown(rowNamed(wrapper, 'req 0').element, 'Enter');
    expect(store.selectedRequestId).toBe(first);
    wrapper.unmount();
  });

  it('时钟按钮展开执行历史，点某一条即查看那次运行', async () => {
    const [id] = seed(1);
    const store = useRequestsStore();
    const wrapper = mountPanel();
    await wrapper.find('.item-main .icon-btn').trigger('click');
    expect(wrapper.find('.history-pop').text()).toContain('执行历史（1）');

    await wrapper.find('.history-row').trigger('click');
    expect(wrapper.find('.history-pop').exists()).toBe(false);
    expect(store.selectedRequestId).toBe(id);
    wrapper.unmount();
  });

  it('「执行该请求」触发一次重新执行', async () => {
    const [id] = seed(1);
    const wrapper = mountPanel();
    await wrapper.find('.item-main').trigger('click');
    await wrapper.find('.action-bar .icon-btn[title="执行该请求"]').trigger('click');
    expect(runMocks.rerun).toHaveBeenCalledWith(id);
    wrapper.unmount();
  });

  it('修改运行配置：保存后名称与并行设置写回数据层', async () => {
    const [id] = seed(1);
    const store = useRequestsStore();
    const wrapper = mountPanel();
    await wrapper.find('.item-main').trigger('click');
    await wrapper.find('.action-bar .icon-btn[title="修改运行配置"]').trigger('click');
    expect(wrapper.find('.modal-overlay').exists()).toBe(true);

    await wrapper.find('#cfg-name').setValue('登录');
    await wrapper.find('.check-row input').setValue(true);
    await buttonByText(wrapper, '保存').trigger('click');
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    expect(store.entries[0]).toMatchObject({ requestId: id, name: '登录', allowParallel: true });
    wrapper.unmount();
  });

  it('请求信息对话框可用 Esc 关闭', async () => {
    seed(1);
    const wrapper = mountPanel();
    await wrapper.find('.item-main').trigger('click');
    await wrapper.find('.action-bar .icon-btn[title="查看请求信息"]').trigger('click');
    const modal = wrapper.find('.modal');
    expect(modal.exists()).toBe(true);
    expect(modal.text()).toContain('执行次数');

    keydown(document.activeElement ?? document.body, 'Escape');
    await flushPromises();
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    wrapper.unmount();
  });

  it('并行询问：「取消」回复 false，「并行发送」回复 true', async () => {
    seed(1);
    const wrapper = mountPanel();
    const first = vi.fn();
    runMocks.parallelHandler?.({ message: '该请求仍在执行中', resolve: first });
    await flushPromises();
    expect(wrapper.find('.modal-text').text()).toContain('该请求仍在执行中');
    await buttonByText(wrapper, '取消').trigger('click');
    expect(first).toHaveBeenCalledWith(false);

    const second = vi.fn();
    runMocks.parallelHandler?.({ message: '该请求仍在执行中', resolve: second });
    await flushPromises();
    await buttonByText(wrapper, '并行发送').trigger('click');
    expect(second).toHaveBeenCalledWith(true);
    expect(wrapper.find('.modal-overlay').exists()).toBe(false);
    wrapper.unmount();
  });

  it('提示条可以关闭', async () => {
    const store = useRequestsStore();
    store.setNotice('出错了');
    const wrapper = mountPanel();
    expect(wrapper.find('.notice').text()).toContain('出错了');
    await wrapper.find('.notice-close').trigger('click');
    expect(wrapper.find('.notice').exists()).toBe(false);
    wrapper.unmount();
  });

  it('清空前先在应用内确认；确认后记录清空', async () => {
    seed(2);
    // 先挂面板再挂对话框宿主（宿主有自己的 Pinia，会成为「活动实例」），store 要提前拿好
    const store = useRequestsStore();
    const wrapper = mountPanel();
    await mountDialogHost();
    await buttonByText(wrapper, '清空').trigger('click');
    const modal = await currentModal();
    expect(currentDialog.value).toMatchObject({ kind: 'confirm', danger: true, confirmText: '清空' });
    expect(modal.text()).toContain('将清空全部请求记录');
    // 确认之前什么都不动
    expect(store.entries).toHaveLength(2);
    await clickDialogButton('清空');

    expect(store.entries).toHaveLength(0);
    expect(wrapper.find('.empty-state').exists()).toBe(true);
    wrapper.unmount();
  });

  it('取消清空则记录原样保留', async () => {
    seed(2);
    // 先挂面板再挂对话框宿主：宿主用的是自己的 Pinia，反过来挂会让面板读到空 store
    const store = useRequestsStore();
    const wrapper = mountPanel();
    await mountDialogHost();
    await buttonByText(wrapper, '清空').trigger('click');
    await clickDialogButton('取消');

    expect(store.entries).toHaveLength(2);
    expect(currentDialog.value).toBeNull();
    wrapper.unmount();
  });
});

describe('分享链接（浏览器版专属）', () => {
  const meta: StartRunMeta = {
    identityKey: '/ws/a.http::登录',
    name: '登录',
    method: 'POST',
    target: 'https://api.example.com/login',
    filePath: '/ws/a.http',
    source: '# @insecure\n### 登录\nPOST https://api.example.com/login\n',
  };

  it('行上有分享按钮：点击复制带 #s= 与请求名的链接，并给出提示', async () => {
    const clipboard = stubClipboard();
    const store = useRequestsStore();
    store.startRun(meta);
    const wrapper = mount(RequestPanel);

    const button = wrapper.find('[aria-label="复制分享链接"]');
    expect(button.exists()).toBe(true);
    await button.trigger('click');
    // 压缩管线里除了微任务还有宏任务，flushPromises 不够
    await settle();

    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    const url = clipboard.writeText.mock.calls[0][0] as string;
    expect(url).toContain('#s=');
    expect(url).toContain(`n=${encodeURIComponent('登录')}`);
    expect(store.notice).toContain('分享链接已复制');
    wrapper.unmount();
  });

  it('源码为空的记录：分享失败要给出说人话的提示', async () => {
    stubClipboard();
    const store = useRequestsStore();
    store.startRun({ ...meta, source: '   ' });
    const wrapper = mount(RequestPanel);

    await wrapper.find('[aria-label="复制分享链接"]').trigger('click');
    await settle();
    expect(store.notice).toContain('分享失败');
    expect(store.notice).toContain('还没有内容');
    wrapper.unmount();
  });

  it('桌面版（有 Tauri 壳）不显示分享按钮', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    const store = useRequestsStore();
    store.startRun(meta);
    const wrapper = mount(RequestPanel);
    expect(wrapper.find('[aria-label="复制分享链接"]').exists()).toBe(false);
    vi.unstubAllGlobals();
    wrapper.unmount();
  });
});
