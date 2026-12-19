import type { DOMWrapper, VueWrapper } from '@vue/test-utils';

/** 按可见文字精确匹配按钮（忽略首尾空白）；找不到时给出明确报错 */
export function buttonByText(wrapper: VueWrapper<any> | DOMWrapper<Element>, text: string): DOMWrapper<HTMLButtonElement> {
  const button = wrapper
    .findAll<HTMLButtonElement>('button')
    .find((b) => b.text().trim() === text);
  if (!button) {
    const labels = wrapper.findAll('button').map((b) => b.text().trim());
    throw new Error(`找不到文字为「${text}」的按钮；现有按钮：${JSON.stringify(labels)}`);
  }
  return button;
}

/** 按可见文字精确匹配任意元素（忽略首尾空白） */
export function byText(wrapper: VueWrapper<any> | DOMWrapper<Element>, selector: string, text: string): DOMWrapper<Element> {
  const el = wrapper.findAll(selector).find((n) => n.text().trim() === text);
  if (!el) throw new Error(`找不到文字为「${text}」的 ${selector}`);
  return el;
}

/** 触发一个会冒泡、可取消的键盘事件 */
export function keydown(target: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}
