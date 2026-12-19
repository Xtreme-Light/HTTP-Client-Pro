import { vi } from 'vitest';
import { trackCleanup } from './mount';

/**
 * 把剪贴板换成 mock。「复制」类按钮的效果只在这里看得到；
 * 界面被卸载时自动还原（happy-dom 里 navigator.clipboard 本来就不存在）。
 */
export function stubClipboard(): { writeText: ReturnType<typeof vi.fn> } {
  const writeText = vi.fn(async (_text: string) => {});
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  trackCleanup(() => {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  });
  return { writeText };
}
