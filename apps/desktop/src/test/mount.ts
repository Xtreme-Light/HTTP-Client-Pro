import { afterEach } from 'vitest';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import type { Component } from 'vue';
import { flushPromises, mount, type GlobalMountOptions, type VueWrapper } from '@vue/test-utils';
import { resetDialogs } from '../composables/useDialogs';

/**
 * 组件测试的共用夹具：独立 Pinia、挂在 document 上、统一的 console / Vue 警告捕获、用例结束自动卸载。
 */

export interface ConsoleRecord {
  level: 'error' | 'warning';
  /** 文本内容（多个参数用空格拼接，Error 取 message） */
  text: string;
}

/** 一次挂载期间的输出捕获：console.error / warn、window error / unhandledrejection、Vue 的 warnHandler / errorHandler */
export interface OutputCapture {
  records: ConsoleRecord[];
  /** 传给 mount 的 global.config，把 Vue 的警告与错误也接进来 */
  vueConfig: {
    warnHandler: (msg: string, _vm: unknown, _trace: string) => void;
    errorHandler: (err: unknown, _vm: unknown, info: string) => void;
  };
}

const textOf = (value: unknown): string => {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

const activeCaptures = new Set<() => void>();

/** 开始捕获输出；调用返回的 stop() 结束 */
export function captureOutput(): OutputCapture & { stop: () => void } {
  const records: ConsoleRecord[] = [];
  const push = (level: ConsoleRecord['level'], args: unknown[]) => {
    records.push({ level, text: args.map(textOf).join(' ') });
  };

  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args: unknown[]) => push('error', args);
  console.warn = (...args: unknown[]) => push('warning', args);

  const onWindowError = (e: ErrorEvent) => push('error', [e.message]);
  const onRejection = (e: PromiseRejectionEvent) => push('error', [`unhandledrejection: ${textOf(e.reason)}`]);
  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onRejection);

  const stop = () => {
    console.error = originalError;
    console.warn = originalWarn;
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onRejection);
    activeCaptures.delete(stop);
  };
  activeCaptures.add(stop);

  return {
    records,
    stop,
    vueConfig: {
      warnHandler: (msg) => push('warning', [`[Vue warn] ${msg}`]),
      errorHandler: (err, _vm, info) => push('error', [`[Vue error in ${info}] ${textOf(err)}`]),
    },
  };
}

/* ---------------- 挂载 ---------------- */

/** 当前用例挂载过的实例，用例结束后统一卸载（不卸载的话旧实例的 window 监听器会干扰后面的用例） */
const mounted: Array<{ unmount: () => void; element: Node }> = [];
/** 与当前这份界面绑定的清理动作：window 监听器、stub …，界面被 unmountAll 换掉时一并执行 */
const cleanups: Array<() => void> = [];

afterEach(() => {
  unmountAll();
});

export function unmountAll(): void {
  // 后挂载的先卸载（弹层通常在后面）
  for (const wrapper of mounted.splice(0).reverse()) {
    // 已经被别处卸载过的不再卸载
    if (wrapper.element.isConnected) wrapper.unmount();
  }
  document.body.innerHTML = '';
  for (const stop of [...activeCaptures]) stop();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  // 对话框队列是全局的：界面都没了，排队中的请求一并按「取消」结束，不漏给下一份界面
  resetDialogs();
}

/** 登记一个清理动作：当前这份界面被卸载时（用例结束，或审计器重新挂载之前）执行 */
export function trackCleanup(cleanup: () => void): void {
  cleanups.push(cleanup);
}

/** 新建一个 Pinia 并设为活动实例 */
export function freshPinia(): Pinia {
  const pinia = createPinia();
  setActivePinia(pinia);
  return pinia;
}

export interface MountAttachedOptions {
  /** 额外的 Pinia（缺省新建） */
  pinia?: Pinia;
  /** 传给 mount 的其它选项（global 里的内容会与这里的合并） */
  global?: Record<string, unknown>;
  props?: Record<string, unknown>;
  stubs?: GlobalMountOptions['stubs'];
}

/**
 * 挂到 document.body 上：焦点、弹层、elementFromPoint 等行为才与真实页面一致。
 * 自动注册独立 Pinia 与输出捕获（返回值里的 capture 可以用来断言 console 是否安静）。
 */
export function mountAttached(
  component: Component,
  options: MountAttachedOptions = {},
): { wrapper: VueWrapper<any>; pinia: Pinia; capture: ReturnType<typeof captureOutput> } {
  const pinia = options.pinia ?? freshPinia();
  const capture = captureOutput();
  const wrapper = mount(component, {
    attachTo: document.body,
    props: options.props,
    global: {
      plugins: [pinia],
      config: capture.vueConfig,
      ...(options.stubs ? { stubs: options.stubs } : {}),
      ...(options.global ?? {}),
    },
  });
  mounted.push(wrapper);
  return { wrapper, pinia, capture };
}

/** 登记一个已经挂载好的实例，让它在用例结束时一并卸载 */
export function track(wrapper: { unmount: () => void; element: Node }): void {
  mounted.push(wrapper);
}

/** 轮询等待某个条件成立（CodeMirror 要等测量周期之后才把行内按钮画到 DOM 上）；超时就照常返回，让断言说话 */
export async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!condition() && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await flushPromises();
}

/** 等所有同步更新、Promise 与定时器为 0 的回调跑完 */
export async function settle(): Promise<void> {
  await flushPromises();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await flushPromises();
}

/** 元素的简短描述，用于在失败信息里指明是哪一个元素 */
export function describeElement(el: Element): string {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return el.tagName.toLowerCase();
  const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const label = (el.getAttribute('aria-label') ?? text) || el.getAttribute('title') || '';
  const cls = (el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.');
  return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${label ? `「${label}」` : ''}`;
}
