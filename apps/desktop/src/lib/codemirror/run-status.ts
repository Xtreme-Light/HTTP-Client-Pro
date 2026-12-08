/**
 * 请求执行状态注册表 — 以「文档路径 + 请求行行号（1-based）」为键，
 * 驱动 gutter 中 ▶ 按钮右下角的状态徽标（转圈 / 绿√ / 红✕）。
 *
 * 状态按文档隔离：请求在 A 标签页发起、用户切到 B 之后才返回时，
 * 徽标只记在 A 自己的行号上，不会画到 B 的同一行；切回 A 时转圈仍在。
 * gutter 只读「当前文档」的那一份记录。
 *
 * CodeMirror gutter markers 只在文档/视口变化时重建，
 * 因此状态变化通过订阅回调触发 runGutter compartment 重配置。
 */

export type RunStatus = 'running' | 'done' | 'error';

const byDoc = new Map<string, Map<number, RunStatus>>();
let activeDoc: string | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

function docStatuses(doc: string): Map<number, RunStatus> {
  let statuses = byDoc.get(doc);
  if (!statuses) {
    statuses = new Map();
    byDoc.set(doc, statuses);
  }
  return statuses;
}

/** 记录某文档第 `line` 行的状态（无论该文档当前是否显示） */
export function setRunStatus(doc: string, line: number, status: RunStatus) {
  const statuses = docStatuses(doc);
  if (statuses.get(line) === status) return;
  statuses.set(line, status);
  notify();
}

/** 当前显示文档第 `line` 行的状态（gutter 用） */
export function getRunStatus(line: number): RunStatus | undefined {
  return activeDoc == null ? undefined : byDoc.get(activeDoc)?.get(line);
}

/** gutter 当前读取的文档 */
export function activeRunDoc(): string | null {
  return activeDoc;
}

/** 编辑器切换到另一个文档：不清状态，之后 getRunStatus 读该文档自己的记录 */
export function setActiveRunDoc(doc: string | null) {
  if (activeDoc === doc) return;
  activeDoc = doc;
  notify();
}

/** 清空当前文档的所有状态（该文档内容变更、行号失效时调用） */
export function clearRunStatuses() {
  if (activeDoc == null) return;
  const statuses = byDoc.get(activeDoc);
  if (!statuses || statuses.size === 0) return;
  statuses.clear();
  notify();
}

/** 丢弃已关闭标签页的记录，`keep` 为仍打开的标签页路径 */
export function pruneRunDocs(keep: readonly string[]) {
  const before = byDoc.size;
  for (const doc of byDoc.keys()) {
    if (!keep.includes(doc)) byDoc.delete(doc);
  }
  if (before !== byDoc.size) notify();
}

/** 订阅状态变化，返回取消订阅函数 */
export function onRunStatusChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
