import { getFs, type TauriFs } from '../lib/backend/fs';
import type { useWorkspaceStore } from '../stores/workspace';
import { showAlert } from './useDialogs';

/**
 * 用户触发的操作要用文件系统时，从这里取。
 *
 * 浏览器调试模式（pnpm dev）没有桌面壳，也就没有文件系统。这类操作点了之后必须说清楚
 * 「为什么没反应」，不能悄悄 return——「引入文件夹」的加号曾经就是这样：按钮一直在，
 * 在浏览器里点却什么都不发生。
 *
 * 返回 null 表示当前环境没有文件系统，此时已经弹出了说明，调用方直接 return 即可。
 * 界面内部的读取（展开目录、取缓存）不走这里，它们本来就该在拿不到时安静地跳过。
 */
export function requireFs(feature: string): TauriFs | null {
  const fs = getFs();
  if (!fs) {
    void showAlert(`「${feature}」要用到文件系统，只有在桌面应用里才能使用。现在是在浏览器里调试。`, {
      title: '需要桌面应用',
      hint: '用 pnpm tauri:dev 启动桌面版后再试。',
    });
  }
  return fs;
}

/**
 * 用户触发的「保存」：快捷键、右键菜单、「未保存的更改」对话框里的「保存」都走这里。
 * 没有文件系统时说明原因，写入失败时提示；返回是否真的保存成功了。
 *
 * 不要在界面代码里直接调 store 的 saveTab：它拿不到文件系统时只返回 false，界面不会有任何反应，
 * 调用方若不看返回值，还会把「没保存」当成「保存成功」接着把标签页关掉。
 */
export async function saveWithFeedback(
  store: ReturnType<typeof useWorkspaceStore>,
  path?: string | null,
): Promise<boolean> {
  const tab = store.getTab(path ?? store.activeTabPath ?? '');
  // 只读示例、设置页本来就不用保存：不算失败，也不用提「需要桌面应用」
  if (!tab || tab.type !== 'file') return false;
  if (!requireFs('保存')) return false;
  try {
    return await store.saveTab(path);
  } catch (e) {
    void showAlert(`无法保存「${tab.name}」：${e instanceof Error ? e.message : String(e)}`, {
      title: '保存失败',
      hint: '请确认对该文件夹有写入权限，或用「另存为」保存到其它位置。',
    });
    return false;
  }
}
