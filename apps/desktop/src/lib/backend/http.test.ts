import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HttpAdapter, encodeVariables } from './http';
import type { DispatchResponse, ExecuteEvent } from '../../types/http';

function mockResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    headers: new Headers(),
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(typeof data === 'string' ? data : JSON.stringify(data)),
    body: null,
  } as Response;
}

/** 按块吐出文本的伪 fetch 响应 — 用于驱动 SSE 流解析 */
function streamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length
            ? { done: false, value: encoder.encode(chunks[i++]) }
            : { done: true, value: undefined },
      }),
    },
  } as unknown as Response;
}

/** 与后端 `env_from_encoded` 相同的解码：base64url(JSON) → 对象 */
function decodeVariables(encoded: string): Record<string, string> {
  const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function collect(iter: AsyncIterable<ExecuteEvent>): Promise<ExecuteEvent[]> {
  const out: ExecuteEvent[] = [];
  for await (const e of iter) out.push(e);
  return out;
}

const sampleResponse: DispatchResponse = {
  status: 200,
  headers: { 'content-type': 'text/plain' },
  body: 'hello',
  elapsed_ms: 42,
  url: 'http://example.com/api',
};

describe('encodeVariables', () => {
  it('round-trips a variable table including non-ASCII values as pure ASCII', () => {
    const vars = { host: 'https://api.example.com', name: '张三 🚀', note: 'a+b/c=d' };
    const encoded = encodeVariables(vars);
    // HTTP 头只允许可见 ASCII：不能出现 + / = 以及任何非 ASCII 字符
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeVariables(encoded)).toEqual(vars);
  });
});

describe('HttpAdapter', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('execute() sends the variable table in X-Variables', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(sampleResponse));
    vi.stubGlobal('fetch', fetchMock);
    const a = new HttpAdapter({ baseUrl: 'http://localhost:8080' });

    await a.execute('GET {{host}}/api\n', { variables: { host: 'http://x' } });

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(decodeVariables(headers['X-Variables'])).toEqual({ host: 'http://x' });
  });

  it('execute() omits X-Variables when there are no variables', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(sampleResponse));
    vi.stubGlobal('fetch', fetchMock);
    const a = new HttpAdapter({ baseUrl: 'http://localhost:8080' });

    await a.execute('GET /api\n', { variables: {} });

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect('X-Variables' in headers).toBe(false);
  });

  it('executeStream() puts the variable table in the vars query parameter', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      streamResponse(['event: done\ndata: {"status":200}\n\n']),
    ));
    const a = new HttpAdapter({ baseUrl: 'http://localhost:8080' });

    await collect(a.executeStream('GET /api\n', { variables: { token: 's3cret' } }));

    const url = new URL((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(url.searchParams.get('vars')).toBe(encodeVariables({ token: 's3cret' }));
  });

  it('executeStream() dispatches an event at the blank line and joins multi-line data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse([
      'event: done\r\ndata: {"status":\r\ndata: 200}\r\n\r\nevent: ping\r\n\r\n',
    ])));
    const a = new HttpAdapter();

    const events = await collect(a.executeStream('GET /api\n'));

    // 跨 chunk 边界 / CRLF / 多行 data 都要能拼成一个完整事件；没有 data 的 ping 事件被忽略
    expect(events).toEqual([{ type: 'done', response: { status: 200 } }]);
  });

  it('executeStream() ends with an error event when the done payload is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse([
      'event: done\ndata: not-json\n\n',
    ])));
    const a = new HttpAdapter();

    const events = await collect(a.executeStream('GET /api\n'));

    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('error');
  });

  it('executeStream() does not let a previous event name leak into a later data line', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse([
      'event: error\ndata: boom\n\ndata: {"status":200}\n\n',
    ])));
    const a = new HttpAdapter();

    // 第二个事件没有 event: 行 — 不是 done，也不该沿用上一个事件的 error
    expect(await collect(a.executeStream('GET /api\n'))).toEqual([{ type: 'error', message: 'boom' }]);
  });

  it('health() returns true when status=ok', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse({ status: 'ok' })));
    const a = new HttpAdapter();
    expect(await a.health()).toBe(true);
  });

  it('health() returns false on network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    const a = new HttpAdapter();
    expect(await a.health()).toBe(false);
  });

  it('execute() sends POST with text/plain body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(sampleResponse));
    vi.stubGlobal('fetch', fetchMock);
    const a = new HttpAdapter({ baseUrl: 'http://localhost:8080' });
    const res = await a.execute('GET /api\n');
    expect(res).toEqual(sampleResponse);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8080/execute',
      expect.objectContaining({
        method: 'POST',
        body: 'GET /api\n',
        headers: expect.objectContaining({ 'Content-Type': 'text/plain' }),
      }),
    );
  });

  it('execute() sends Bearer token when configured', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(sampleResponse));
    vi.stubGlobal('fetch', fetchMock);
    const a = new HttpAdapter({ token: 's3cret' });
    await a.execute('GET /api\n');
    const call = fetchMock.mock.calls[0];
    expect(call[1].headers.Authorization).toBe('Bearer s3cret');
  });

  it('execute() throws on non-2xx', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse('bad request', false, 400)));
    const a = new HttpAdapter();
    await expect(a.execute('GET /api\n')).rejects.toThrow('HTTP 400');
  });

  it('detectAdapter() returns HttpAdapter in browser (no __TAURI__)', async () => {
    vi.stubGlobal('window', { __TAURI__: undefined });
    const { detectAdapter } = await import('./index');
    const adapter = detectAdapter();
    expect(adapter.constructor.name).toBe('HttpAdapter');
  });

  it('detectAdapter() returns TauriAdapter when __TAURI__ is present', async () => {
    vi.stubGlobal('window', { __TAURI__: {} });
    const { detectAdapter } = await import('./index');
    const adapter = detectAdapter();
    expect(adapter.constructor.name).toBe('TauriAdapter');
  });
});
