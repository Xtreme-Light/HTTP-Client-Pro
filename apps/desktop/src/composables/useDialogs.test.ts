import { describe, expect, it } from 'vitest';
import {
  answerDialog,
  currentDialog,
  resetDialogs,
  showAlert,
  showConfirm,
  showPrompt,
} from './useDialogs';

describe('useDialogs', () => {
  it('alert / confirm / prompt 的默认文案与语义', async () => {
    const alert = showAlert('当前已是最新版本', { title: '检查更新' });
    expect(currentDialog.value).toMatchObject({
      kind: 'alert', title: '检查更新', message: '当前已是最新版本', confirmText: '确定',
    });
    answerDialog(true);
    await expect(alert).resolves.toBeUndefined();

    const confirm = showConfirm('将删除该文件，删除后无法恢复。', { title: '确认删除', confirmText: '删除', danger: true });
    expect(currentDialog.value).toMatchObject({
      kind: 'confirm', title: '确认删除', confirmText: '删除', cancelText: '取消', danger: true,
    });
    answerDialog(false);
    await expect(confirm).resolves.toBe(false);

    const prompt = showPrompt('输入保存路径：', { defaultValue: '/ws/a.http' });
    expect(currentDialog.value).toMatchObject({ kind: 'prompt', title: '请输入', defaultValue: '/ws/a.http' });
    answerDialog('/ws/b.http');
    await expect(prompt).resolves.toBe('/ws/b.http');
  });

  it('prompt 取消时得到 null，确认时得到输入内容', async () => {
    const cancelled = showPrompt('路径？');
    answerDialog(null);
    await expect(cancelled).resolves.toBeNull();

    const confirmed = showConfirm('确定？');
    answerDialog(true);
    await expect(confirmed).resolves.toBe(true);
  });

  it('同时弹出多个时排队，逐个显示，一个都不会丢', async () => {
    const results: string[] = [];
    const first = showAlert('第一个').then(() => results.push('1'));
    const second = showAlert('第二个', { title: '第二个' }).then(() => results.push('2'));
    expect(currentDialog.value?.message).toBe('第一个');

    answerDialog(true);
    // 第二个立刻顶上
    expect(currentDialog.value?.message).toBe('第二个');
    answerDialog(true);
    await Promise.all([first, second]);
    expect(results).toEqual(['1', '2']);
    expect(currentDialog.value).toBeNull();
  });

  it('没有打开中的对话框时 answerDialog 什么都不做', () => {
    expect(() => answerDialog(true)).not.toThrow();
  });

  it('resetDialogs 把排队的请求全部按「取消」结束', async () => {
    const first = showConfirm('一');
    const second = showConfirm('二');
    resetDialogs();
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(false);
    expect(currentDialog.value).toBeNull();
  });
});
