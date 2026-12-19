import { nextTick, onBeforeUnmount, onUnmounted, ref, useId, watch, type Ref } from 'vue';

/**
 * 模态对话框的共用行为：Esc 关闭、焦点移入并在关闭后归还、Tab 焦点圈、对话框语义。
 *
 * `open` 由调用方持有（受控），关闭一律通过 `onClose` 回调交回调用方决定——
 * 进行中的任务（下载等）可以在回调里拒绝关闭。
 *
 * 用法（对话框元素上 `ref` + `v-bind`）：
 * ```vue
 * <div ref="dialogRef" v-bind="dialogProps" class="modal">…</div>
 * ```
 */

/**
 * 打开中的对话框栈（模块级）。两个对话框可能同时存在（比如未保存询问上面再弹一个保存失败的提示），
 * 一次 Esc 只关最上层的那个，焦点圈也只由最上层的对话框把守。
 */
const modalStack: object[] = [];

/** 对话框内可按 Tab 到达的元素（跳过禁用项与 tabindex=-1 的容器） */
const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function useModal(open: Ref<boolean>, options: { onClose: () => void }) {
  const dialogRef = ref<HTMLElement | null>(null);
  const titleId = useId();
  const token = {};

  /** 绑到对话框元素上：对话框语义 + 标题关联（标题元素的 id 为 dialogTitleId） */
  const dialogProps = {
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    tabindex: '-1',
  } as const;

  /** 打开对话框之前的焦点元素，关闭后归还 */
  let returnFocus: HTMLElement | null = null;

  function tabbables(): HTMLElement[] {
    const el = dialogRef.value;
    return el ? [...el.querySelectorAll<HTMLElement>(TABBABLE)] : [];
  }

  function isTopmost(): boolean {
    return modalStack[modalStack.length - 1] === token;
  }

  function onDocKeydown(e: KeyboardEvent) {
    if (!isTopmost()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      options.onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const dialog = dialogRef.value;
    if (!dialog) return;
    const items = tabbables();
    const active = document.activeElement;
    if (items.length === 0 || !(active instanceof HTMLElement) || !dialog.contains(active)) {
      // 没有可聚焦元素，或焦点跑到对话框外：拉回对话框
      e.preventDefault();
      (items.length === 0 ? dialog : e.shiftKey ? items[items.length - 1]! : items[0]!).focus();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  /**
   * 对话框开着时，焦点却丢了（典型：被聚焦的按钮变成禁用，浏览器会把焦点丢回 body）。
   * 等浏览器处理完这次焦点变化再看：焦点确实丢在 body 上才拉回来。
   * 被有意挪到别的元素上（比如上层对话框关闭时把焦点还给它的触发元素）不插手。
   */
  function onDocFocusOut() {
    queueMicrotask(() => {
      const dialog = dialogRef.value;
      const active = document.activeElement;
      if (!dialog || !open.value || !isTopmost()) return;
      if (active === null || active === document.body) (tabbables()[0] ?? dialog).focus();
    });
  }

  function detach() {
    document.removeEventListener('keydown', onDocKeydown, true);
    document.removeEventListener('focusout', onDocFocusOut, true);
    const index = modalStack.lastIndexOf(token);
    if (index !== -1) modalStack.splice(index, 1);
  }

  watch(
    open,
    async (isOpen) => {
      if (isOpen) {
        const active = document.activeElement;
        returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
        await nextTick();
        const dialog = dialogRef.value;
        if (!dialog || !open.value) return;
        // 优先 autofocus 元素，其次第一个可聚焦元素，都没有则聚焦对话框自身
        (dialog.querySelector<HTMLElement>('[autofocus]') ?? tabbables()[0] ?? dialog).focus();
        detach();
        modalStack.push(token);
        document.addEventListener('keydown', onDocKeydown, true);
        document.addEventListener('focusout', onDocFocusOut, true);
      } else {
        detach();
        const target = returnFocus;
        returnFocus = null;
        if (target?.isConnected) target.focus();
      }
    },
    { immediate: true },
  );

  /**
   * 回答完就被 v-if 整个卸载的对话框（比如 AppDialogs）等不到 open 变成 false，
   * 卸载前也要把焦点还回去，否则焦点会掉到 body，下一次 Tab 只能从页面开头走。
   * 必须赶在卸载前：这时触发元素还在文档里，紧接着挂载的下一个对话框（排队的下一个）
   * 也才能把它记成自己的归还目标。
   */
  onBeforeUnmount(() => {
    const dialog = dialogRef.value;
    if (!dialog || !dialog.contains(document.activeElement)) return;
    const target = returnFocus;
    returnFocus = null;
    target?.focus();
  });

  onUnmounted(detach);

  return { dialogRef, dialogProps, dialogTitleId: titleId };
}
