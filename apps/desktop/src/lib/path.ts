/**
 * 将 Windows 反斜杠路径统一为正斜杠，保证跨平台下路径字符串可比较。
 *
 * 后端（Rust）在 Windows 上返回的路径使用 `\` 分隔，而前端引导逻辑用 `/`
 * 拼接，导致同一文件产生两个不同源的字符串。统一规范化为正斜杠后：
 * - 标签页去重（按路径精确匹配）生效；
 * - 侧栏 `parentDirOf` / 新建 / 重命名等基于 `/` 的拼接一致；
 * - Rust `std::fs` 在 Windows 上同样接受正斜杠，读写不受影响。
 */
export function normalizePath(p: string): string {
  return p.replace(/\\/g, '/');
}

/**
 * 返回路径的父目录（正斜杠规范化后）。无分隔符时返回空串。
 * 例：`/ws/a.http` → `/ws`；`C:/ws/a.http` → `C:/ws`。
 */
export function dirName(p: string): string {
  const norm = normalizePath(p);
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '' : norm.slice(0, idx);
}

/**
 * 路径重定位 — `p` 等于 `oldRoot` 或位于 `oldRoot` 目录之下时，把该前缀改写为 `newRoot`；
 * 无关路径返回 null。
 * 磁盘上的文件 / 目录被重命名或移动后，用它让标签页、展开状态、请求集合跟着新路径走。
 * 例：`relocatePath('/ws/api/v1.http', '/ws/api', '/ws/apis')` → `'/ws/apis/v1.http'`。
 */
export function relocatePath(p: string, oldRoot: string, newRoot: string): string | null {
  const target = normalizePath(p);
  const from = normalizePath(oldRoot);
  const to = normalizePath(newRoot);
  // 空前缀会匹配所有路径 — 没有旧路径就什么都不改
  if (!from) return null;
  if (target === from) return to;
  return target.startsWith(`${from}/`) ? to + target.slice(from.length) : null;
}
