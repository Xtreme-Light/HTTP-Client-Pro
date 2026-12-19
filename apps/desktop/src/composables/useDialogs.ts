import { readonly, ref } from 'vue';

/**
 * 应用内对话框（取代系统的 alert / confirm / prompt）。
 *
 * 系统对话框在 Tauri 的 webview 里样式与主题无关、会阻塞整个渲染进程、也无法自动化测试，
 * 所以统一走这里：任何组件都能直接调用，宿主组件 AppDialogs（挂在 App.vue 上）负责显示。
 * 同时发生的请求按先来后到排队，逐个显示，不会互相覆盖或丢失。
 */

export type DialogKind = 'alert' | 'confirm' | 'prompt';

/** 对话框结束时交给调用方的值：confirm → boolean；prompt → 输入内容或 null；alert → 无意义 */
export type DialogAnswer = boolean | string | null;

export interface DialogRequest {
  kind: DialogKind;
  title: string;
  /** 正文：说清楚发生了什么 */
  message: string;
  /** 下一步建议（可选） */
  hint?: string;
  confirmText: string;
  cancelText: string;
  /** 确认按钮是破坏性操作：按钮用危险色，打开时默认焦点落在「取消」上 */
  danger?: boolean;
  /** 仅 prompt */
  defaultValue?: string;
  placeholder?: string;
  inputLabel?: string;
}

interface DialogItem extends DialogRequest {
  id: number;
  resolve: (value: DialogAnswer) => void;
}

const current = ref<DialogItem | null>(null);
const queue: DialogItem[] = [];
let seq = 0;

function showNext() {
  current.value = queue.shift() ?? null;
}

function enqueue(request: DialogRequest): Promise<DialogAnswer> {
  return new Promise((resolve) => {
    queue.push({ ...request, id: ++seq, resolve });
    if (!current.value) showNext();
  });
}

/** 当前显示中的对话框（只读） */
export const currentDialog = readonly(current);

/** 结束当前对话框并显示队列里的下一个；没有打开中的对话框时什么都不做 */
export function answerDialog(value: DialogAnswer) {
  const item = current.value;
  if (!item) return;
  current.value = null;
  item.resolve(value);
  showNext();
}

/** 提示：只有一个「确定」按钮 */
export function showAlert(
  message: string,
  options: { title?: string; hint?: string; confirmText?: string } = {},
): Promise<void> {
  return enqueue({
    kind: 'alert',
    title: options.title ?? '提示',
    message,
    hint: options.hint,
    confirmText: options.confirmText ?? '确定',
    cancelText: '取消',
  }).then(() => undefined);
}

/** 确认：resolve 为 true（确认）或 false（取消 / Esc / 点遮罩） */
export function showConfirm(
  message: string,
  options: { title?: string; hint?: string; confirmText?: string; cancelText?: string; danger?: boolean } = {},
): Promise<boolean> {
  return enqueue({
    kind: 'confirm',
    title: options.title ?? '请确认',
    message,
    hint: options.hint,
    confirmText: options.confirmText ?? '确定',
    cancelText: options.cancelText ?? '取消',
    danger: options.danger,
  }).then((value) => value === true);
}

/** 输入：resolve 为输入内容，取消 / Esc / 点遮罩时为 null */
export function showPrompt(
  message: string,
  options: { title?: string; hint?: string; defaultValue?: string; placeholder?: string; inputLabel?: string; confirmText?: string } = {},
): Promise<string | null> {
  return enqueue({
    kind: 'prompt',
    title: options.title ?? '请输入',
    message,
    hint: options.hint,
    confirmText: options.confirmText ?? '确定',
    cancelText: '取消',
    defaultValue: options.defaultValue,
    placeholder: options.placeholder,
    inputLabel: options.inputLabel,
  }).then((value) => (typeof value === 'string' ? value : null));
}

/** 仅测试使用：把当前与排队中的请求全部按「取消」结束，恢复到初始状态 */
export function resetDialogs() {
  const pending = current.value ? [current.value, ...queue] : [...queue];
  current.value = null;
  queue.length = 0;
  for (const item of pending) {
    item.resolve(item.kind === 'confirm' ? false : null);
  }
}
