import { describe, it, expect } from 'vitest';
import {
  reasonPhrase,
  humanizeSize,
  formatContentLength,
  formatElapsed,
  formatConsole,
} from './console-format';
import type { DispatchResponse } from '../types/http';

describe('reasonPhrase', () => {
  it('maps known statuses', () => {
    expect(reasonPhrase(200)).toBe('OK');
    expect(reasonPhrase(404)).toBe('Not Found');
    expect(reasonPhrase(500)).toBe('Internal Server Error');
  });
  it('falls back to empty for unknown', () => {
    expect(reasonPhrase(599)).toBe('');
  });
});

describe('humanizeSize', () => {
  it('uses bytes below 1000', () => {
    expect(humanizeSize(0)).toBe('0 B');
    expect(humanizeSize(999)).toBe('999 B');
  });
  it('rounds to kB/MB (1000-base)', () => {
    expect(humanizeSize(3997)).toBe('4 kB');
    expect(humanizeSize(1_500_000)).toBe('2 MB');
  });
});

describe('formatContentLength', () => {
  it('shows raw bytes plus humanized', () => {
    expect(formatContentLength(3997)).toBe('3997 bytes (4 kB)');
  });
});

describe('formatElapsed', () => {
  it('splits seconds and millis', () => {
    expect(formatElapsed(3971)).toBe('3971ms (3 s 971 ms)');
    expect(formatElapsed(120)).toBe('120ms (120 ms)');
  });
});

function resp(overrides: Partial<DispatchResponse> = {}): DispatchResponse {
  return {
    status: 200,
    headers: {},
    body: '',
    elapsed_ms: 0,
    url: 'https://x.test/api',
    http_version: 'HTTP/1.1',
    ...overrides,
  };
}

describe('formatConsole', () => {
  it('renders the request line and status line with headers', () => {
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test/api',
      response: resp({
        status: 200,
        http_version: 'HTTP/1.1',
        headers: { 'Content-Type': 'text/plain', Vary: 'Origin' },
        body: 'hello',
        elapsed_ms: 5,
        content_length: 5,
      }),
    });
    const lines = out.split('\n');
    expect(lines[0]).toBe('GET https://x.test/api');
    expect(lines[2]).toBe('HTTP/1.1 200 OK');
    expect(out).toContain('Content-Type: text/plain');
    expect(out).toContain('Vary: Origin');
    expect(out).toContain('hello');
    expect(lines[lines.length - 1]).toBe(
      'Response code: 200 (OK); Time: 5ms (5 ms); Content length: 5 bytes (5 B)',
    );
  });

  it('saves binary responses to a file instead of dumping bytes', () => {
    const out = formatConsole({
      method: 'POST',
      target: 'https://x.test/import',
      response: resp({
        status: 200,
        binary: true,
        file_name: '错误信息-5.xlsx',
        saved_path: '/ws/.http-history/错误信息-5.xlsx',
        body: '',
        content_length: 3997,
        elapsed_ms: 3971,
        headers: {
          'Content-disposition': "attachment;filename*=utf-8''%E9%94%99.xlsx",
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=utf-8',
        },
      }),
    });
    expect(out).not.toContain('PK');
    expect(out).toContain('Response file saved.');
    expect(out).toContain('> 错误信息-5.xlsx');
    expect(out).toContain(
      'Response code: 200 (OK); Time: 3971ms (3 s 971 ms); Content length: 3997 bytes (4 kB)',
    );
  });

  it('reports a save failure', () => {
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test/file',
      response: resp({
        status: 200,
        binary: true,
        saved_path: null,
        file_name: 'a.bin',
        save_error: 'permission denied',
      }),
    });
    expect(out).toContain('Failed to save response file.');
    expect(out).toContain('> permission denied');
  });

  it('pretty-prints JSON bodies', () => {
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test/json',
      response: resp({
        status: 200,
        headers: { 'Content-Type': 'application/json' },
        body: '{"a":1}',
        content_length: 7,
      }),
    });
    expect(out).toContain('{\n  "a": 1\n}');
  });

  it('handles a missing response', () => {
    const out = formatConsole({ method: 'GET', target: 'https://x.test', response: null });
    expect(out).toBe('GET https://x.test\n');
  });

  it('computes content length from the body when absent', () => {
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test',
      response: resp({ status: 204, body: '', headers: {} }),
    });
    expect(out).toContain('Content length: 0 bytes (0 B)');
  });
});

describe('formatConsole — 脚本结果与循环', () => {
  // 回归：响应处理脚本的 tests / logs / 诊断以前根本不显示
  it('lists handler tests, logs, errors and written files after the summary', () => {
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test/api',
      response: resp({
        status: 200,
        headers: {},
        body: '',
        script: {
          tests: [
            { name: 'ok', passed: true },
            { name: 'bad', passed: false, message: 'boom' },
          ],
          logs: ['hello', 'world'],
          diagnostics: ['script error: ReferenceError: nope'],
        },
        files_written: ['/ws/out.json'],
      }),
    });
    const lines = out.split('\n');
    expect(out).toContain('Test passed: ok');
    expect(out).toContain('Test failed: bad — boom');
    expect(out).toContain('Script output:\nhello\nworld');
    expect(out).toContain('Script error: script error: ReferenceError: nope');
    expect(out).toContain('File written: /ws/out.json');
    // 摘要行在前，脚本结果紧随其后
    const summary = lines.findIndex((l) => l.startsWith('Response code:'));
    const firstTest = lines.findIndex((l) => l.startsWith('Test passed:'));
    expect(summary).toBeGreaterThan(-1);
    expect(firstTest).toBe(summary + 1);
  });

  it('keeps repeated response headers from header_list', () => {
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test',
      response: {
        status: 200,
        headers: { 'set-cookie': 'b=2' },
        header_list: [
          ['set-cookie', 'a=1'],
          ['set-cookie', 'b=2'],
          ['content-type', 'text/plain'],
        ],
        body: '',
        elapsed_ms: 1,
        url: 'https://x.test',
      },
    });
    expect(out).toContain('set-cookie: a=1\nset-cookie: b=2\ncontent-type: text/plain');
  });

  it('prints every loop iteration in order, the last one last', () => {
    const iteration = (status: number, url: string): DispatchResponse => ({
      status,
      headers: {},
      body: '',
      elapsed_ms: 1,
      url,
      script: { logs: [`log ${status}`] },
    });
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test/items/{{$$.ids}}',
      response: {
        ...iteration(202, 'https://x.test/items/3'),
        iterations: [iteration(200, 'https://x.test/items/1'), iteration(201, 'https://x.test/items/2')],
      },
    });
    expect(out).toContain('iteration 1/3');
    expect(out).toContain('iteration 3/3');
    const first = out.indexOf('HTTP/1.1 200 OK');
    const second = out.indexOf('HTTP/1.1 201 Created');
    const third = out.indexOf('HTTP/1.1 202 Accepted');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(second);
    expect(second).toBeLessThan(third);
    // 请求行只在最前面出现一次
    expect(out.startsWith('GET https://x.test/items/{{$$.ids}}\n')).toBe(true);
  });

  it('adds nothing when there is no script result', () => {
    const out = formatConsole({
      method: 'GET',
      target: 'https://x.test',
      response: resp({ status: 200, body: '', headers: {} }),
    });
    expect(out).not.toContain('Test ');
    expect(out).not.toContain('Script ');
    expect(out).not.toContain('iteration');
  });
});

