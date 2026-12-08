/** DispatchResponse — mirrors `http_core::dispatch::DispatchResponse` / http-web's JSON. */
export interface DispatchResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  elapsed_ms: number;
  url: string;
  /** HTTP version of the status line, e.g. `HTTP/1.1`. */
  http_version?: string;
  /** Body size in bytes (before any text conversion). */
  content_length?: number;
  /** True when the response was a binary download saved to disk. */
  binary?: boolean;
  /** De-duplicated file name written to disk (binary responses only). */
  file_name?: string | null;
  /** Absolute path of the saved file (binary responses only). */
  saved_path?: string | null;
  /** Present when saving a binary response failed. */
  save_error?: string | null;
  /**
   * 按线上顺序的响应头 `[名称, 值]`，保留重复的头（如多个 `Set-Cookie`）。
   * `headers` 是对象，重名只留最后一个。
   */
  header_list?: [string, string][];
  /** 实际发出的请求（前置脚本的 `request.variables.set` 写入之后）。 */
  request?: { method: string; url: string; headers: [string, string][]; body: string | null } | null;
  /** 响应处理脚本（`> {% … %}`）的结果。 */
  script?: ScriptResult;
  /** `>>` / `>>!` / `<>` 写出的文件。 */
  files_written?: string[];
  /** JSONPath 循环请求里更早的各次迭代；顶层字段是最后一次迭代。 */
  iterations?: DispatchResponse[];
}

/** `client.test(name, fn)` 的结果。 */
export interface ScriptTest {
  name: string;
  passed: boolean;
  message?: string | null;
}

/** 响应处理脚本执行后的产出。 */
export interface ScriptResult {
  tests?: ScriptTest[];
  /** `client.log(...)` 的输出。 */
  logs?: string[];
  /** 脚本异常与断言失败。 */
  diagnostics?: string[];
}

/** SSE event from `GET /sse/execute`. */
export type ExecuteEvent =
  | { type: 'done'; response: DispatchResponse }
  | { type: 'error'; message: string };

/** Options passed to `BackendAdapter.execute`. */
export interface ExecuteOptions {
  signal?: AbortSignal;
  /** Directory where binary (download) responses are saved. */
  saveDir?: string;
  /**
   * `{{var}}` 替换用的变量表（当前选中环境的全部变量）。
   * 替换在后端完成 — 不传的话后端只会用一个空环境，占位符原样发给服务器。
   */
  variables?: Record<string, string>;
  /**
   * 当前 `.http` 文件所在目录：`< file`、`> file.js`、`>>`、`<>` 的相对路径
   * 都相对它解析。只有桌面端（Tauri）用得上；Web 端的目录是服务端配置。
   */
  baseDir?: string;
}

/** Platform-agnostic backend — implemented by `http.ts` (REST) and `tauri.ts` (IPC). */
export interface BackendAdapter {
  health(): Promise<boolean>;
  execute(source: string, opts?: ExecuteOptions): Promise<DispatchResponse>;
  executeStream(source: string, opts?: ExecuteOptions): AsyncIterable<ExecuteEvent>;
}
