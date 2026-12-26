/**
 * 在浏览器测试里挂上整个 App：真实的样式、字体、Splitpanes、CodeMirror，
 * 文件系统和后端是 mock，写在测试文件里（App.browser.test.ts；浏览器模式下 vi.mock 不能放进单独的模块）。
 */
import type { BrowserPage } from 'vitest/browser';
import type { VueWrapper } from '@vue/test-utils';
import App from '../../App.vue';
import { useEnvironmentStore } from '../../stores/environment';
import { useRequestStore } from '../../stores/request';
import { useRequestsStore } from '../../stores/requests';
import { useSettingsStore } from '../../stores/settings';
import { useWorkspaceStore } from '../../stores/workspace';
import { DEFAULT_FONT_SIZE, FONT_SIZES } from '../../lib/fonts';
import { freshPinia, mountAttached, settle, trackCleanup, unmountAll, waitFor, type ConsoleRecord } from '../mount';
import { resetVfs, vfs } from '../vfs';
import { resetBridge } from './bridge';
import { captureResourceErrors } from './output';
import { settleLayout } from './audit';
import '../../styles/global.css';
import '../../styles/controls.css';

export interface MountOptions {
  theme?: 'dark' | 'light';
  tabPosition?: 'top' | 'left' | 'right';
  width?: number;
  height?: number;
  /** 字号（px），设置里可选的档位之一（默认 13）。调到最大时最容易暴露「写死尺寸的容器装不下缩放后的控件」 */
  fontSize?: number;
}

export interface AppHandle {
  wrapper: VueWrapper<any>;
  pinia: ReturnType<typeof freshPinia>;
  settings: ReturnType<typeof useSettingsStore>;
  workspace: ReturnType<typeof useWorkspaceStore>;
  requests: ReturnType<typeof useRequestsStore>;
  /** 块级 store：当前源码解析出的请求块与选中块（分享落地测试用） */
  request: ReturnType<typeof useRequestStore>;
  environment: ReturnType<typeof useEnvironmentStore>;
  /** 挂载期间的 console / Vue / 资源加载输出（逐条文字） */
  output: () => string[];
  /** 同一份输出的原始记录，给运行时审计器用（它要读实时的数组） */
  capture: { records: ConsoleRecord[] };
}

/**
 * 挂一个全新的 App。窗口尺寸、主题、标签栏位置在这里定；之后用 page 做真实交互。
 * 用完调 unmountAll()（每个用例结束也会自动卸载）。
 */
export async function mountApp(page: BrowserPage, options: MountOptions = {}): Promise<AppHandle> {
  unmountAll();
  resetVfs();
  resetBridge();
  localStorage.clear();
  await page.viewport(options.width ?? 1200, options.height ?? 800);

  const pinia = freshPinia();
  const settings = useSettingsStore(pinia);
  settings.themeId = options.theme ?? 'dark';
  settings.tabPosition = options.tabPosition ?? 'top';
  settings.fontSize = options.fontSize ?? DEFAULT_FONT_SIZE;
  if (!FONT_SIZES.includes(settings.fontSize)) throw new Error(`字号 ${settings.fontSize} 不在设置的可选档位里`);
  // 正常由 main.ts 在启动时把主题写进 CSS 变量
  settings.applyDom();

  const { wrapper, capture } = mountAttached(App, { pinia });
  // 资源加载失败并入同一份记录：审计器和断言都只看它
  const resources = captureResourceErrors((text) => capture.records.push({ level: 'error', text }));
  trackCleanup(resources.stop);
  await settle();
  await settleLayout();

  return {
    wrapper,
    pinia,
    settings,
    workspace: useWorkspaceStore(pinia),
    requests: useRequestsStore(pinia),
    request: useRequestStore(pinia),
    environment: useEnvironmentStore(pinia),
    output: () => capture.records.map((r) => `${r.level}：${r.text}`),
    capture,
  };
}

/** 在默认工作区里放一个文件并打开它（侧栏的目录树也展开；expandRoot 为 false 时只打开标签页） */
export async function openFile(
  handle: AppHandle,
  path = '/ws/a.http',
  content = '### 登录\nGET http://a.local/login\n',
  expandRoot = true,
): Promise<void> {
  vfs.files.set(path, content);
  await handle.workspace.openFile(path, path.slice(path.lastIndexOf('/') + 1), content);
  if (expandRoot) {
    // 侧栏挂载后自己去取默认工作区，等根目录那一行出来
    await waitFor(() => !!document.querySelector('.root-node'));
    await handle.wrapper.find('.root-node').trigger('click');
  }
  await settle();
}

/** 记一次已完成的请求：请求集合里出现一行，响应面板显示结果 */
export function runRequest(handle: AppHandle): void {
  const run = handle.requests.startRun({
    identityKey: '/ws/a.http::登录',
    name: '登录',
    method: 'GET',
    target: 'http://a.local/login',
    filePath: '/ws/a.http',
    source: '### 登录\nGET http://a.local/login\n',
  });
  handle.requests.finishOk(run.requestId, run.runId, {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: '{"token": "abc-token-1", "items": [1, 2, 3]}',
    elapsed_ms: 12,
    url: 'http://a.local/login',
  } as never);
}
