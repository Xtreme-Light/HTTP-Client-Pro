import { describeElement } from '../mount';

/**
 * 资源加载失败（样式表、字体、脚本 404）不会经过 console.error，浏览器直接记在控制台里。
 * 这里在捕获阶段接住元素上的 error 事件，把这类失败也纳入「console 零报错」。
 */
export function captureResourceErrors(push: (text: string) => void = () => {}): { stop: () => void } {
  const onError = (e: ErrorEvent): void => {
    const target = e.target as Element | null;
    if (target && target !== (window as unknown) && typeof target.tagName === 'string') {
      push(`资源加载失败：${describeElement(target)} ${(target as HTMLElement).dataset?.src ?? (target as HTMLLinkElement).href ?? ''}`.trim());
    }
  };
  window.addEventListener('error', onError, true);
  return { stop: () => window.removeEventListener('error', onError, true) };
}
