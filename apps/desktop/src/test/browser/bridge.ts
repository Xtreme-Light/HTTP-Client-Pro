/**
 * 测试文件里的 mock 工厂和场景之间的通道：vi.mock 的工厂会被提升到文件顶部，
 * 不能直接引用 import 进来的变量，只能像这样在运行时互传。
 * 每次 mountApp 都会清空。
 */
export const bridge = {
  /** RequestPanel 注册的「是否并行发送」询问入口 */
  parallelHandler: null as null | ((p: { message: string; resolve: (allow: boolean) => void }) => void),
  /** 更新下载的进度回调 */
  onDownloadProgress: null as null | ((chunk: number, total: number | null) => void),
  /** 「下载并安装」实际做的事；为 null 时一直挂着不结束 */
  install: null as null | (() => Promise<void>),
};

export function resetBridge(): void {
  bridge.parallelHandler = null;
  bridge.onDownloadProgress = null;
  bridge.install = null;
}
