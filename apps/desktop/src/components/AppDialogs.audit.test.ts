/**
 * AppDialogs 运行时审计：提示 / 确认 / 危险确认 / 输入四种对话框里的每个按钮点了都有效果，
 * 而且回答确实送到了调用方。
 */
import { describe, expect, it, vi } from 'vitest';
import AppDialogs from './AppDialogs.vue';
import { resetDialogs, showAlert, showConfirm, showPrompt } from '../composables/useDialogs';
import { auditButtons, DISMISS_BUTTONS, formatProblems, type AuditSession } from '../test/audit';
import { mountAttached, settle } from '../test/mount';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

type Kind = 'alert' | 'confirm' | 'danger' | 'prompt';

async function setup(kind: Kind): Promise<AuditSession> {
  // 对话框队列是全局的：上一次挂载没回答的请求不能排到这一次前面
  resetDialogs();
  const { wrapper, capture } = mountAttached(AppDialogs);
  // 调用方拿到的回答：按钮真正的效果在这里
  const answers: string[] = [];
  const receive = (value: unknown) => {
    answers.push(JSON.stringify(value) ?? String(value));
  };
  if (kind === 'alert') void showAlert('有 2 个文件还没保存。', { title: '注意' }).then(receive);
  if (kind === 'confirm') void showConfirm('确定要离开吗？').then(receive);
  if (kind === 'danger') {
    void showConfirm('将删除该文件，删除后无法恢复。', { title: '确认删除文件', confirmText: '删除', danger: true }).then(receive);
  }
  if (kind === 'prompt') void showPrompt('输入新的文件名：', { defaultValue: 'a.http' }).then(receive);
  await settle();
  return { wrapper, capture, probes: { answers: () => answers } };
}

describe('AppDialogs 审计', () => {
  const cases: [Kind, string[], string[]][] = [
    ['alert', ['确定'], ['"确定"']],
    ['confirm', ['取消', '确定'], ['"取消"', '"确定"']],
    ['danger', ['取消', '删除'], ['"取消"', '"删除"']],
    ['prompt', ['取消', '确定'], ['"取消"', '"确定"']],
  ];

  for (const [kind, buttons] of cases) {
    it(`${kind}：每个按钮点了都有效果（回答送到了调用方），console 安静`, async () => {
      const report = await auditButtons({
        state: kind,
        setup: () => setup(kind),
        // 提示框只有「确定」一个按钮：看完关掉就是它的全部作用
        dismiss: kind === 'alert' ? [...DISMISS_BUTTONS, { button: /「确定」$/, reason: '提示框只有「确定」，看完关掉' }] : undefined,
      });
      expect(formatProblems(report.problems)).toBe('');
      expect(report.paths.map((p) => p.replace(/^.*「/, '「'))).toEqual(buttons.map((b) => `「${b}」`));
    });
  }

  it('四种回答互不相同：确认是 true、取消是 false 或 null、输入是填的内容', async () => {
    const answersOf = async (kind: Kind, button: string): Promise<string[]> => {
      const session = await setup(kind);
      const target = [...session.wrapper.element.querySelectorAll('button')].find((b) => b.textContent?.trim() === button);
      target?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await settle();
      return (session.probes!.answers as () => string[])();
    };
    expect(await answersOf('confirm', '确定')).toEqual(['true']);
    expect(await answersOf('confirm', '取消')).toEqual(['false']);
    expect(await answersOf('danger', '删除')).toEqual(['true']);
    expect(await answersOf('danger', '取消')).toEqual(['false']);
    expect(await answersOf('prompt', '确定')).toEqual(['"a.http"']);
    expect(await answersOf('prompt', '取消')).toEqual(['null']);
  });
});
