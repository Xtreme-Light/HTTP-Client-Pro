import { getActivePinia, setActivePinia, type Pinia } from 'pinia';
import { flushPromises, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import AppDialogs from '../components/AppDialogs.vue';
import { currentDialog, resetDialogs } from '../composables/useDialogs';
import { buttonByText } from './dom';
import { mountAttached, track, unmountAll } from './mount';

/**
 * 应用内对话框的测试夹具。showAlert / showConfirm / showPrompt 是全局的，宿主组件 AppDialogs
 * 只在 App.vue 里挂载；单独测试某个组件时用这里的函数把宿主也挂上，再像用户一样点按钮。
 *
 * 宿主实例登记在 test/mount.ts 里，由那里的 afterEach 统一卸载；调用方只需在 afterEach 里
 * 调一次 unmountDialogHost() 把排队中的对话框清干净。
 */
let host: VueWrapper<any> | null = null;

function activePiniaOrNull(): Pinia | null {
  try {
    return getActivePinia() ?? null;
  } catch {
    return null;
  }
}

/**
 * 挂载对话框宿主（不卸载被测组件）；清掉上一个测试遗留的对话框。
 * 宿主自己不用 Pinia，挂完把「当前活动的 Pinia」还原成被测组件那一个，
 * 这样用例里不带参数的 useXxxStore() 仍然指向被测组件的 store。
 */
export async function mountDialogHost(): Promise<VueWrapper<any>> {
  resetDialogs();
  const previous = activePiniaOrNull();
  const { wrapper } = mountAttached(AppDialogs);
  if (previous) setActivePinia(previous);
  host = wrapper;
  await flushPromises();
  return wrapper;
}

/** 卸载本用例挂载的全部实例；排队中的对话框请求按「取消」结束（见 unmountAll），不把状态漏给下一个测试 */
export function unmountDialogHost(): void {
  host = null;
  unmountAll();
}

/** 当前显示中的对话框 */
export async function currentModal(): Promise<DOMWrapper<Element>> {
  await flushPromises();
  if (!host) throw new Error('先调用 mountDialogHost()');
  const modal = host.find('.modal');
  if (!modal.exists()) {
    throw new Error(`当前没有对话框（currentDialog=${JSON.stringify(currentDialog.value?.kind ?? null)}）`);
  }
  return modal;
}

/** 点对话框里指定文字的按钮（「删除」「取消」「确定」…） */
export async function clickDialogButton(text: string): Promise<void> {
  await flushPromises();
  if (!host) throw new Error('先调用 mountDialogHost()');
  await buttonByText(host, text).trigger('click');
  await flushPromises();
}

/** 登记一个由测试自己 mount 的实例，让它在用例结束时一并卸载 */
export function trackForUnmount(wrapper: VueWrapper<any>): void {
  track(wrapper);
}
