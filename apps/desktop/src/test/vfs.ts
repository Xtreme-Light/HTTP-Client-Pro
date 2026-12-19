import type { TauriFs } from '../lib/backend/fs';
import type { FileEntry } from '../stores/workspace';

/**
 * 内存虚拟文件系统 — 模拟 Tauri 侧的文件命令，结构与 lib/backend/fs 的真实实现一致。
 *
 * 测试文件里的用法（vi.mock 必须写在各测试文件里，因为路径是相对的）：
 * ```ts
 * vi.mock('../lib/backend/fs', async () => {
 *   const { vfs } = await import('../test/vfs');
 *   return { getFs: () => vfs.fs };
 * });
 * import { vfs, resetVfs } from '../test/vfs';
 * ```
 * 同一个测试文件里 mock 工厂与测试代码拿到的是同一个实例。
 */

export interface FileMeta {
  createdAt?: number;
  modifiedAt?: number;
}

const parentOf = (p: string): string => p.substring(0, p.lastIndexOf('/'));
const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

export function createVfs() {
  const vfs = {
    /** 文件路径 → 内容 */
    files: new Map<string, string>(),
    /** 目录路径集合（不含隐式存在的父目录） */
    dirs: new Set<string>(),
    /** 可选的时间戳，用于验证按创建 / 修改时间排序 */
    meta: new Map<string, FileMeta>(),
    /** 调用记录：`write:<path>` / `reveal:<path>` …，用于断言「有没有真的调到文件系统」 */
    calls: [] as string[],
    /** 「另存为」「引入文件夹」「打开文件」对话框的返回值 */
    savePath: null as string | null,
    pickedDirectory: null as string | null,
    pickedFile: null as string | null,
    /** 置 true 时 deleteFile 报错，用于验证删除失败的提示 */
    failDelete: false,
    /** 置 true 时 readFile 报错，用于验证打开文件失败的提示 */
    failRead: false,
    /** 置 true 时三个系统选择框（文件夹 / 文件 / 保存路径）都报错，用于验证「选择框打不开」时的提示 */
    failPick: false,
    fs: null as unknown as TauriFs,
    reset(): void {
      vfs.files.clear();
      vfs.dirs.clear();
      vfs.meta.clear();
      vfs.calls.length = 0;
      vfs.savePath = null;
      vfs.pickedDirectory = null;
      vfs.pickedFile = null;
      vfs.failDelete = false;
      vfs.failRead = false;
      vfs.failPick = false;
    },
  };

  vfs.fs = {
    async listDir(path: string): Promise<FileEntry[]> {
      const items: FileEntry[] = [];
      for (const p of vfs.files.keys()) {
        if (parentOf(p) === path) {
          const meta = vfs.meta.get(p);
          items.push({
            name: baseName(p),
            path: p,
            isDir: false,
            createdAt: meta?.createdAt,
            modifiedAt: meta?.modifiedAt,
          });
        }
      }
      for (const d of vfs.dirs) {
        if (parentOf(d) === path) items.push({ name: baseName(d), path: d, isDir: true });
      }
      return items;
    },

    async readFile(path: string): Promise<string> {
      if (vfs.failRead) throw new Error(`permission denied: ${path}`);
      const c = vfs.files.get(path);
      if (c === undefined) throw new Error(`Failed to read file: ${path}`);
      return c;
    },

    async writeFile(path: string, content: string): Promise<void> {
      vfs.calls.push(`write:${path}`);
      vfs.files.set(path, content);
    },

    async createFile(path: string): Promise<void> {
      vfs.calls.push(`create:${path}`);
      if (vfs.files.has(path) || vfs.dirs.has(path)) throw new Error(`File already exists: ${path}`);
      vfs.files.set(path, '');
    },

    async createDir(path: string): Promise<void> {
      vfs.calls.push(`mkdir:${path}`);
      if (vfs.files.has(path) || vfs.dirs.has(path)) throw new Error(`Directory already exists: ${path}`);
      vfs.dirs.add(path);
    },

    /** 与后端 rename_path 一致：目标已存在时拒绝，绝不覆盖 */
    async renamePath(oldPath: string, newPath: string): Promise<void> {
      vfs.calls.push(`rename:${oldPath}->${newPath}`);
      if (vfs.files.has(newPath) || vfs.dirs.has(newPath)) {
        throw new Error(`Target already exists: ${newPath}`);
      }
      if (vfs.files.has(oldPath)) {
        vfs.files.set(newPath, vfs.files.get(oldPath)!);
        vfs.files.delete(oldPath);
        return;
      }
      if (!vfs.dirs.has(oldPath)) throw new Error(`Failed to rename: ${oldPath}`);
      // 目录改名：其下的文件与子目录一并搬走
      for (const p of [...vfs.files.keys()]) {
        if (p.startsWith(`${oldPath}/`)) {
          vfs.files.set(newPath + p.slice(oldPath.length), vfs.files.get(p)!);
          vfs.files.delete(p);
        }
      }
      for (const d of [...vfs.dirs]) {
        if (d.startsWith(`${oldPath}/`)) {
          vfs.dirs.add(newPath + d.slice(oldPath.length));
          vfs.dirs.delete(d);
        }
      }
      vfs.dirs.delete(oldPath);
      vfs.dirs.add(newPath);
    },

    async deleteFile(path: string): Promise<void> {
      vfs.calls.push(`delete:${path}`);
      if (vfs.failDelete) throw new Error('permission denied');
      if (!vfs.files.delete(path)) vfs.dirs.delete(path);
    },

    async getDefaultWorkspace(): Promise<string> {
      return '/ws';
    },

    async pickDirectory(): Promise<string | null> {
      vfs.calls.push('pickDirectory');
      if (vfs.failPick) throw new Error('dialog unavailable');
      return vfs.pickedDirectory;
    },

    async pickFile(): Promise<string | null> {
      vfs.calls.push('pickFile');
      if (vfs.failPick) throw new Error('dialog unavailable');
      return vfs.pickedFile;
    },

    async revealInDir(path: string): Promise<void> {
      vfs.calls.push(`reveal:${path}`);
    },

    async pickSavePath(defaultPath?: string): Promise<string | null> {
      vfs.calls.push(`pickSavePath:${defaultPath ?? ''}`);
      if (vfs.failPick) throw new Error('dialog unavailable');
      return vfs.savePath;
    },
  };

  return vfs;
}

export type Vfs = ReturnType<typeof createVfs>;

/** 测试文件共用的单例；每个用例开始前调用 resetVfs() */
export const vfs = createVfs();

export function resetVfs(): void {
  vfs.reset();
}
