/**
 * 浏览器测试里的真实交互：走浏览器的命中测试与输入管线，被挡住的元素就是点不到，
 * 这和 happy-dom 里直接派发事件不一样。
 */
import { userEvent } from 'vitest/browser';

/** 取一个一定存在的元素；不存在时报出选择器，而不是返回 null 让后面莫名失败 */
export function q<K extends keyof HTMLElementTagNameMap>(selector: K): HTMLElementTagNameMap[K];
export function q(selector: string): HTMLElement;
export function q(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`页面上找不到 ${selector}`);
  return el;
}

/** 鼠标左键点击（按元素中心的真实坐标） */
export async function click(selector: string): Promise<HTMLElement> {
  const el = q(selector);
  await userEvent.click(el);
  return el;
}

/** 点击一个已经拿到的元素 */
export async function clickElement(el: HTMLElement): Promise<void> {
  await userEvent.click(el);
}

/** 右键点击 */
export async function rightClick(selector: string): Promise<HTMLElement> {
  const el = q(selector);
  await userEvent.click(el, { button: 'right' });
  return el;
}

/** 双击 */
export async function doubleClick(selector: string): Promise<HTMLElement> {
  const el = q(selector);
  await userEvent.dblClick(el);
  return el;
}

/** 按键：'{Escape}'、'{Shift>}{F10}{/Shift}'、'a' */
export async function press(keys: string): Promise<void> {
  await userEvent.keyboard(keys);
}

/** 把焦点放到某个元素上，再按键 */
export async function focusAndPress(selector: string, keys: string): Promise<void> {
  q(selector).focus();
  await userEvent.keyboard(keys);
}

/** 输入文字（逐个按键） */
export async function type(selector: string, text: string): Promise<void> {
  await userEvent.type(q(selector), text);
}
