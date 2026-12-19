import { trackCleanup } from './mount';

/**
 * 记录 window 上出现过的自定义事件。有些按钮自己不做事、把事情交给上层：
 * 「另存为…」派发 app:save-as 由 App.vue 打开保存对话框。单独审计这个组件时，效果只有在这里看得到。
 *
 * 返回的数组随当前这份界面存活：界面被卸载时监听器自动移除，数组留在观察点里不会漏给下一份。
 */
export function recordWindowEvents(...types: string[]): string[] {
  const seen: string[] = [];
  const handlers = types.map((type) => {
    const handler = () => {
      seen.push(type);
    };
    window.addEventListener(type, handler);
    return [type, handler] as const;
  });
  trackCleanup(() => {
    for (const [type, handler] of handlers) window.removeEventListener(type, handler);
  });
  return seen;
}
