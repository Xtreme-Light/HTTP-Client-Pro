import type { BackendAdapter, DispatchResponse, ExecuteEvent, ExecuteOptions } from '../../types/http';

export interface HttpAdapterOptions {
  baseUrl?: string;
  token?: string;
}

/**
 * 把变量表编码成能放进 HTTP 头 / 查询串的纯 ASCII 字符串：base64url(JSON)。
 * 变量值常含非 ASCII（中文等），而 HTTP 头只允许可见 ASCII；后端用同样的格式解码。
 */
export function encodeVariables(vars: Record<string, string>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(vars));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** REST adapter — talks to http-web (axum) via fetch. */
export class HttpAdapter implements BackendAdapter {
  private baseUrl: string;
  private token?: string;

  constructor(opts: HttpAdapterOptions = {}) {
    this.baseUrl = opts.baseUrl ?? '';
    this.token = opts.token;
  }

  private authHeaders(): Record<string, string> {
    return this.token ? { Authorization: `Bearer ${this.token}` } : {};
  }

  /** 有变量时才带 `X-Variables`，避免空环境也占一个请求头 */
  private variablesHeader(vars?: Record<string, string>): Record<string, string> {
    if (!vars || Object.keys(vars).length === 0) return {};
    return { 'X-Variables': encodeVariables(vars) };
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/healthz`);
      if (!res.ok) return false;
      const json = await res.json();
      return json?.status === 'ok';
    } catch {
      return false;
    }
  }

  async execute(source: string, opts?: ExecuteOptions): Promise<DispatchResponse> {
    const headers: Record<string, string> = {
      'Content-Type': 'text/plain',
      ...this.authHeaders(),
      ...this.variablesHeader(opts?.variables),
    };
    if (opts?.saveDir) headers['X-Save-Dir'] = opts.saveDir;
    const res = await fetch(`${this.baseUrl}/execute`, {
      method: 'POST',
      headers,
      body: source,
      signal: opts?.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
    }
    const json = await res.json();
    return json as DispatchResponse;
  }

  async *executeStream(source: string, opts?: ExecuteOptions): AsyncIterable<ExecuteEvent> {
    let url = `${this.baseUrl}/sse/execute?src=${encodeURIComponent(source)}`;
    if (opts?.saveDir) url += `&save_dir=${encodeURIComponent(opts.saveDir)}`;
    if (opts?.variables && Object.keys(opts.variables).length > 0) {
      url += `&vars=${encodeURIComponent(encodeVariables(opts.variables))}`;
    }
    const res = await fetch(url, {
      headers: this.authHeaders(),
      signal: opts?.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }
    if (!res.body) throw new Error('no response body');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let eventName = '';
    let dataLines: string[] = [];

    /** 按事件类型派发一个完整事件；没有 data 行的事件（如 keep-alive）不派发 */
    const flushEvent = function* (name: string, data: string | null): Generator<ExecuteEvent> {
      if (data === null) return;
      if (name === 'done') {
        try {
          yield { type: 'done', response: JSON.parse(data) as DispatchResponse };
        } catch (e) {
          // 载荷不是合法 JSON 也要以 error 事件结束流，而不是让整个生成器抛出
          yield { type: 'error', message: `invalid done event: ${e instanceof Error ? e.message : String(e)}` };
        }
      } else if (name === 'error') {
        yield { type: 'error', message: data };
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const raw of lines) {
        // CRLF 流的行尾 \r 一并去掉
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        // 空行 = 事件结束（SSE 规范）；多行 data: 按 \n 拼接
        if (line === '') {
          yield* flushEvent(eventName, dataLines.length > 0 ? dataLines.join('\n') : null);
          eventName = '';
          dataLines = [];
        } else if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).replace(/^ /, ''));
        }
      }
    }
    // 流在事件结束前（没有 trailing 空行）就断了 — 把最后这个事件派发出去
    yield* flushEvent(eventName, dataLines.length > 0 ? dataLines.join('\n') : null);
  }
}
