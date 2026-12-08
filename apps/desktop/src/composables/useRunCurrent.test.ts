/**
 * useRunCurrent — 执行请求的编排逻辑测试。
 *
 * 重点覆盖「编辑器内容防抖写回 store」导致的执行时机问题：
 * 执行前必须先冲刷，否则刚编辑完点 ▶ 会拿旧源码 / 旧行号定位请求块。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useRequestStore } from '../stores/request';
import { useRequestsStore } from '../stores/requests';
import { useEnvironmentStore } from '../stores/environment';
import { useWorkspaceStore } from '../stores/workspace';
import { getRunStatus, setActiveRunDoc } from '../lib/codemirror/run-status';
import type { BackendAdapter, DispatchResponse, ExecuteOptions } from '../types/http';
import { setBackendAdapter, setSourceFlusher, useRunCurrent } from './useRunCurrent';

/** execute 收到的请求源码，按调用顺序 */
const executed: string[] = [];
/** execute 收到的选项，按调用顺序 */
const executedOpts: (ExecuteOptions | undefined)[] = [];

function stubAdapter(): BackendAdapter {
  return {
    health: async () => true,
    async execute(source, opts) {
      executed.push(source);
      executedOpts.push(opts);
      return { status: 200, headers: {}, body: 'ok', elapsed_ms: 1, url: 'http://a' };
    },
    async *executeStream() {
      /* 测试不走流式接口 */
    },
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  executed.length = 0;
  executedOpts.length = 0;
  setBackendAdapter(stubAdapter());
  setSourceFlusher(null);
});

describe('run — 把请求原样、连同当前环境变量交给后端', () => {
  // 回归：以前发给后端的是重新序列化的文本，请求上方的指令全部丢失
  it('sends the block as written, including the directives above the request line', async () => {
    const requestStore = useRequestStore();
    requestStore.setSource('### raw\n# @no-redirect\n# @timeout 1500\nGET http://a/1\n');

    const { run } = useRunCurrent();
    await run(0);

    expect(executed[0]).toContain('# @no-redirect');
    expect(executed[0]).toContain('# @timeout 1500');
  });

  // 回归：此前变量根本不传，后端用空环境，{{var}} 原样发给服务器
  it('passes the variables of the selected environment with every run', async () => {
    const requestStore = useRequestStore();
    requestStore.setSource('GET http://a/?k={{token}}\n');
    const envStore = useEnvironmentStore();
    envStore.setVar('token', 's3cret');

    const { run } = useRunCurrent();
    await run(0);

    expect(executedOpts).toHaveLength(1);
    expect(executedOpts[0]?.variables).toEqual({ token: 's3cret' });
  });

  it('takes a snapshot, so later edits do not change an in-flight request', async () => {
    const requestStore = useRequestStore();
    requestStore.setSource('GET http://a/\n');
    const envStore = useEnvironmentStore();
    envStore.setVar('token', 'before');
    const { run } = useRunCurrent();
    await run(0);
    const snapshot = executedOpts[0]?.variables;

    envStore.setVar('token', 'after');

    expect(snapshot).toEqual({ token: 'before' });
    expect(executedOpts[0]?.variables).toEqual({ token: 'before' });
  });
});

describe('run — 执行前冲刷编辑器内容', () => {
  it('一次点击就用编辑器最新源码发起（store 里还是防抖前的旧内容）', async () => {
    const requestStore = useRequestStore();
    // 旧内容只有一个块；编辑器里已经多出一个块，但还没写回 store
    requestStore.setSource('### old\nGET http://a/old\n');
    const latest = '### old\nGET http://a/old\n\n### new\nGET http://a/new\n';
    setSourceFlusher(() => requestStore.setSource(latest));

    const { run } = useRunCurrent();
    await run(1); // 点击第 2 个块的 ▶

    expect(executed).toHaveLength(1);
    expect(executed[0]).toContain('http://a/new');
  });

  it('不冲刷时旧块列表定位不到新块 — 不发请求，只给提示', async () => {
    const requestStore = useRequestStore();
    requestStore.setSource('### old\nGET http://a/old\n');

    const { run } = useRunCurrent();
    await run(1);

    expect(executed).toHaveLength(0);
    expect(useRequestsStore().notice).toContain('未找到请求');
  });

  it('快捷键路径（不传索引）同样先冲刷再取当前块', async () => {
    const requestStore = useRequestStore();
    requestStore.setSource('GET http://a/old\n');
    setSourceFlusher(() => requestStore.setSource('GET http://a/new\n'));

    const { run } = useRunCurrent();
    await run();

    expect(executed).toHaveLength(1);
    expect(executed[0]).toContain('http://a/new');
  });
});

describe('rerun — 二次执行前冲刷编辑器内容', () => {
  it('块仍在编辑器中时用最新源码执行', async () => {
    const requestStore = useRequestStore();
    const requestsStore = useRequestsStore();
    requestStore.setSource('### named\nGET http://a/1\n');

    const { run, rerun } = useRunCurrent();
    await run(0);
    const entry = requestsStore.entries[0];
    expect(entry).toBeTruthy();

    // 模拟「改了 URL 但防抖还没写回 store」
    setSourceFlusher(() => requestStore.setSource('### named\nGET http://a/2\n'));
    await rerun(entry.requestId);

    expect(executed).toHaveLength(2);
    expect(executed[1]).toContain('http://a/2');
  });
});

describe('run — 执行状态徽标按标签页隔离', () => {
  // 回归：以前徽标只按裸行号记，A 里执行的请求在切到 B 之后才返回，
  // 「完成」徽标会画到 B 的同一行上
  it('a result that arrives after switching tabs is recorded for its own document', async () => {
    const workspaceStore = useWorkspaceStore();
    const requestStore = useRequestStore();
    await workspaceStore.openFile('/ws/a.http', 'a.http', '### a\nGET http://a/1\n');
    setActiveRunDoc('/ws/a.http');

    let release!: (res: DispatchResponse) => void;
    setBackendAdapter({
      health: async () => true,
      execute: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      async *executeStream() {
        /* 测试不走流式接口 */
      },
    });

    const { run } = useRunCurrent();
    const pending = run(0);
    expect(getRunStatus(2)).toBe('running');

    // 请求还没返回就切到另一个标签页
    await workspaceStore.openFile('/ws/b.http', 'b.http', '### b\nGET http://b/1\n');
    setActiveRunDoc('/ws/b.http');
    expect(getRunStatus(2)).toBeUndefined();

    release({ status: 200, headers: {}, body: 'ok', elapsed_ms: 1, url: 'http://a/1' });
    await pending;

    // B 的同一行没有徽标；切回 A 能看到「完成」
    expect(getRunStatus(2)).toBeUndefined();
    setActiveRunDoc('/ws/a.http');
    expect(getRunStatus(2)).toBe('done');
  });
});

describe('run — 把当前文件所在目录交给后端', () => {
  // 回归：以前不传，`< file` / `> file.js` / `>>` / `<>` 只能相对后端进程的 CWD 解析
  it('passes the directory of the current file as baseDir', async () => {
    const workspaceStore = useWorkspaceStore();
    await workspaceStore.openFile('/ws/api/a.http', 'a.http', 'GET http://a/1\n');
    const requestStore = useRequestStore();
    requestStore.setSource('GET http://a/1\n');

    await useRunCurrent().run(0);

    expect(executedOpts[0]?.baseDir).toBe('/ws/api');
  });

  it('omits baseDir for an untitled tab', async () => {
    const workspaceStore = useWorkspaceStore();
    await workspaceStore.openFile('untitled-1', 'Untitled.http', 'GET http://a/1\n');
    const requestStore = useRequestStore();
    requestStore.setSource('GET http://a/1\n');

    await useRunCurrent().run(0);

    expect(executedOpts[0]?.baseDir).toBeUndefined();
  });
});

