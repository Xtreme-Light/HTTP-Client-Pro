import { describe, expect, it } from 'vitest';
import {
  clearRunStatuses,
  getRunStatus,
  onRunStatusChange,
  pruneRunDocs,
  setActiveRunDoc,
  setRunStatus,
} from './run-status';

describe('run-status — 状态按文档隔离', () => {
  it('the gutter reads only the active document', () => {
    setRunStatus('/a.http', 3, 'done');

    // 回归：以前状态只按裸行号存，A 的请求在切到 B 之后才返回，徽标会画到 B 的同一行
    expect(getRunStatus(3)).toBeUndefined();
    setActiveRunDoc('/b.http');
    expect(getRunStatus(3)).toBeUndefined();
    setActiveRunDoc('/a.http');
    expect(getRunStatus(3)).toBe('done');
  });

  it('a late result lands on the document it was started in', () => {
    setActiveRunDoc('/a.http');
    setRunStatus('/a.http', 5, 'running');
    setActiveRunDoc('/b.http');
    setRunStatus('/a.http', 5, 'done');

    expect(getRunStatus(5)).toBeUndefined();
    setActiveRunDoc('/a.http');
    expect(getRunStatus(5)).toBe('done');
  });

  it('clearing after an edit only affects the active document', () => {
    setRunStatus('/a.http', 2, 'done');
    setRunStatus('/b.http', 2, 'error');

    setActiveRunDoc('/a.http');
    clearRunStatuses();
    expect(getRunStatus(2)).toBeUndefined();

    setActiveRunDoc('/b.http');
    expect(getRunStatus(2)).toBe('error');
  });

  it('prune drops the records of closed tabs only', () => {
    setRunStatus('/a.http', 2, 'done');
    setRunStatus('/b.http', 2, 'done');
    pruneRunDocs(['/a.http']);

    setActiveRunDoc('/b.http');
    expect(getRunStatus(2)).toBeUndefined();
    setActiveRunDoc('/a.http');
    expect(getRunStatus(2)).toBe('done');
  });
});

describe('run-status — 订阅通知', () => {
  it('notifies on status change, document switch and clear', () => {
    let calls = 0;
    const off = onRunStatusChange(() => {
      calls += 1;
    });

    setRunStatus('/a.http', 1, 'running');
    // 同一状态重复写入不通知
    setRunStatus('/a.http', 1, 'running');
    // 切到同一文档不通知
    setActiveRunDoc('/a.http');
    setActiveRunDoc('/b.http');
    setActiveRunDoc('/a.http');
    clearRunStatuses();
    // 已清空再清不通知
    clearRunStatuses();
    pruneRunDocs(['/nope.http']);

    expect(calls).toBe(5);
    off();
  });
});
