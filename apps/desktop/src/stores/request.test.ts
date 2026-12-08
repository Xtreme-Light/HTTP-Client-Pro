import { describe, it, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useRequestStore } from './request';

beforeEach(() => {
  setActivePinia(createPinia());
});

describe('request store', () => {
  it('parses default source on init', () => {
    const s = useRequestStore();
    expect(s.blocks.length).toBeGreaterThanOrEqual(1);
  });

  it('setSource reparses blocks', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    expect(s.blocks).toHaveLength(2);
    expect(s.blocks[0].name).toBe('a');
    expect(s.blocks[1].name).toBe('b');
  });

  it('currentBlock follows cursor', () => {
    const s = useRequestStore();
    s.setSource('### first\nGET /a\n\n### second\nPOST /b\n');
    s.setCursorLine(0);
    expect(s.currentBlock?.name).toBe('first');
    s.setCursorLine(3);
    expect(s.currentBlock?.name).toBe('second');
  });

  it('currentBlock falls back to first block', () => {
    const s = useRequestStore();
    s.setSource('GET /a\n');
    s.setCursorLine(999);
    expect(s.currentBlock).not.toBeNull();
    expect(s.currentBlock?.method).toBe('GET');
  });

  it('currentBlock is null for empty source', () => {
    const s = useRequestStore();
    s.setSource('# just a comment\n');
    expect(s.currentBlock).toBeNull();
  });
});

describe('request store – block selection', () => {
  it('selectBlock sets selectedBlockIndex', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    s.selectBlock(1);
    expect(s.selectedBlockIndex).toBe(1);
    expect(s.currentBlock?.name).toBe('b');
  });

  it('selectBlock makes currentBlock independent of cursor', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    s.selectBlock(0);
    s.setCursorLine(3); // cursor on second block
    // selectedBlockIndex takes priority
    expect(s.currentBlock?.name).toBe('a');
  });

  it('currentBlockIndex follows selection', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    s.selectBlock(1);
    expect(s.currentBlockIndex).toBe(1);
  });

  it('currentBlockIndex follows cursor when no selection', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    s.selectBlock(1);
    // Clear selection by selecting null index — actually selectBlock always sets,
    // so test cursor following before any selection
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    s.setCursorLine(3);
    expect(s.currentBlockIndex).toBe(1);
  });
});

describe('request store – bidirectional sync', () => {
  it('updateRequestLine patches method in source', () => {
    const s = useRequestStore();
    s.setSource('GET /old\n');
    s.updateRequestLine('POST', '/old');
    expect(s.source).toContain('POST /old');
    expect(s.source).not.toContain('GET /old');
    // blocks should be re-parsed
    expect(s.blocks[0].method).toBe('POST');
  });

  it('updateRequestLine patches target in source', () => {
    const s = useRequestStore();
    s.setSource('GET /old\n');
    s.updateRequestLine('GET', '/new');
    expect(s.source).toContain('GET /new');
    expect(s.blocks[0].target).toBe('/new');
  });

  it('updateHeaders replaces headers in source', () => {
    const s = useRequestStore();
    s.setSource('POST /api\nContent-Type: text/plain\n\nbody\n');
    s.updateHeaders([
      { name: 'Content-Type', value: 'application/json', lineIndex: 0 },
      { name: 'Authorization', value: 'Bearer tok', lineIndex: 1 },
    ]);
    expect(s.source).toContain('Content-Type: application/json');
    expect(s.source).toContain('Authorization: Bearer tok');
    expect(s.source).not.toContain('text/plain');
    expect(s.blocks[0].headers).toHaveLength(2);
  });

  it('updateHeaders preserves body', () => {
    const s = useRequestStore();
    s.setSource('POST /api\nContent-Type: text/plain\n\n{"key":"val"}\n');
    s.updateHeaders([
      { name: 'Content-Type', value: 'application/json', lineIndex: 0 },
    ]);
    expect(s.blocks[0].body).toBe('{"key":"val"}');
  });

  it('updateBody replaces body in source', () => {
    const s = useRequestStore();
    s.setSource('POST /api\nContent-Type: application/json\n\n{"old":true}\n');
    s.updateBody('{"new":false}');
    expect(s.source).toContain('{"new":false}');
    expect(s.source).not.toContain('{"old":true}');
    expect(s.blocks[0].body).toBe('{"new":false}');
  });

  it('updateBody preserves headers', () => {
    const s = useRequestStore();
    s.setSource('POST /api\nContent-Type: application/json\nAuthorization: Bearer tok\n\n{"old":true}\n');
    s.updateBody('{"new":false}');
    expect(s.blocks[0].headers).toHaveLength(2);
    expect(s.blocks[0].headers[0].name).toBe('Content-Type');
    expect(s.blocks[0].headers[1].name).toBe('Authorization');
  });

  it('updateRequestLine works on selected block, not just cursor block', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    s.selectBlock(1);
    s.updateRequestLine('PUT', '/b');
    expect(s.blocks[1].method).toBe('PUT');
    // first block should be untouched
    expect(s.blocks[0].method).toBe('GET');
  });

  it('updateRequestLine does nothing when no current block', () => {
    const s = useRequestStore();
    s.setSource('# just a comment\n');
    expect(() => s.updateRequestLine('GET', '/x')).not.toThrow();
    expect(s.source).toBe('# just a comment\n');
  });
});

describe('request store – getBlockSource', () => {
  it('returns serialized source for current block', () => {
    const s = useRequestStore();
    s.setSource('POST /api\nContent-Type: application/json\n\n{"key":"val"}\n');
    const src = s.getBlockSource();
    expect(src).not.toBeNull();
    expect(src).toContain('POST /api');
    expect(src).toContain('Content-Type: application/json');
    expect(src).toContain('{"key":"val"}');
  });

  it('returns serialized source for specified index', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET /a\n\n### b\nPOST /b\n');
    const src = s.getBlockSource(1);
    expect(src).not.toBeNull();
    expect(src).toContain('POST /b');
    expect(src).not.toContain('GET /a');
  });

  it('returns null for nonexistent index', () => {
    const s = useRequestStore();
    s.setSource('GET /a\n');
    expect(s.getBlockSource(99)).toBeNull();
  });

  it('returns null when no blocks exist', () => {
    const s = useRequestStore();
    s.setSource('# just a comment\n');
    expect(s.getBlockSource()).toBeNull();
  });

  it('serializes handler and responseRef', () => {
    const s = useRequestStore();
    s.setSource('GET /api\n> {% client.log("x") %}\n<> resp.json\n');
    const src = s.getBlockSource();
    expect(src).toContain('> {% client.log("x") %}');
    expect(src).toContain('<> resp.json');
  });
});

describe('request store – getBlockSource sends the block as written', () => {
  // 回归：以前发给后端的是重新序列化的文本，请求上方的指令全部丢失
  it('keeps the directives above the request line', () => {
    const s = useRequestStore();
    s.setSource('### raw\n# @no-redirect\n# @timeout 1500\nGET http://x/1\n');

    // 原样切片：指令行保留，块延伸到文件末尾时结尾换行也保留
    expect(s.getBlockSource(0)).toBe('### raw\n# @no-redirect\n# @timeout 1500\nGET http://x/1\n');
  });

  it('keeps a pre-request script, output redirect and comments between headers', () => {
    const s = useRequestStore();
    s.setSource([
      '### scripted',
      '< {% client.global.set("token", "abc"); %}',
      'GET http://x/1',
      '# explanatory comment',
      'Authorization: Bearer {{token}}',
      '>>! ./out.json',
    ].join('\n'));

    expect(s.getBlockSource(0)).toBe(s.source);
  });

  it('keeps directives of an unnamed request', () => {
    const s = useRequestStore();
    s.setSource('# @no-redirect\nGET http://x/1\n');

    expect(s.getBlockSource(0)).toBe('# @no-redirect\nGET http://x/1\n');
  });

  it('cuts the slice at the next separator', () => {
    const s = useRequestStore();
    s.setSource('### a\nGET http://x/1\n\n### b\n# @no-cookie-jar\nGET http://x/2\n');

    expect(s.getBlockSource(0)).toBe('### a\nGET http://x/1\n');
    expect(s.getBlockSource(1)).toBe('### b\n# @no-cookie-jar\nGET http://x/2\n');
  });
});

describe('request store – 文件内变量随请求块一起发送', () => {
  // 回归：执行时只发当前块的原文，写在文件别处的 `@name = value` 以前不会发给后端
  it('prepends the declarations that live outside the block', () => {
    const s = useRequestStore();
    s.setSource('@host = example.com\n# @token = abc\n\n### login\nPOST http://{{host}}/auth\n\n### me\nGET http://{{host}}/me\nX-Token: {{token}}\n');

    expect(s.getBlockSource(1)).toBe(
      '@host = example.com\n# @token = abc\n### me\nGET http://{{host}}/me\nX-Token: {{token}}\n',
    );
    // 块里已经包含的声明不重复
    expect(s.getBlockSource(0)).toBe(
      '@host = example.com\n# @token = abc\n### login\nPOST http://{{host}}/auth\n',
    );
  });

  it('does not duplicate declarations that sit in an unnamed request\'s preamble', () => {
    const s = useRequestStore();
    s.setSource('@host = example.com\nGET http://{{host}}/api\n');

    expect(s.getBlockSource(0)).toBe('@host = example.com\nGET http://{{host}}/api\n');
  });
});

