/**
 * auditButtons 自检：审计器本身得先证明它抓得住「点了没反应」「console 报错」「处理函数不存在」。
 * 这里故意放一个带问题的夹具组件（src/test/fixtures/AuditHost.vue）。
 */
import { describe, expect, it, vi } from 'vitest';
import { mountAttached } from './mount';
import { auditButtons, formatProblems, isAlreadyActive } from './audit';
import AuditHost from './fixtures/AuditHost.vue';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

const setup = (
  variant: 'ok' | 'inert' | 'noisy' | 'broken' | 'tabs' | 'overlay' | 'covered',
  probes?: Record<string, () => unknown>,
) => async () => {
  const { wrapper, capture } = mountAttached(AuditHost, { props: { variant } });
  return { wrapper, capture, probes };
};

describe('auditButtons', () => {
  it('正常的按钮全部通过，并且递归审计了面板里的按钮', async () => {
    const report = await auditButtons({ state: '正常', setup: setup('ok') });
    expect(formatProblems(report.problems)).toBe('');
    // 加一 / 发事件 / 开面板 / 里面加十 四个按钮各点了一次，递归时「开面板」又点了一次
    expect(report.paths).toEqual(['button.btn「加一」', 'button.btn「发事件」', 'button.btn「开面板」', 'button.btn「开面板」 → button.btn「里面加十」']);
    expect(report.clicks).toBe(6);
  });

  it('点了什么都不变的按钮被报出来', async () => {
    const report = await auditButtons({ state: '没反应的按钮', setup: setup('inert') });
    const noEffect = report.problems.filter((p) => p.kind === 'no-effect');
    expect(noEffect).toHaveLength(1);
    expect(noEffect[0]!.path).toContain('没反应');
    expect(formatProblems(report.problems)).toContain('事件没绑定或绑定了没生效');
  });

  it('登记为「本来就没效果」的按钮不报，但要写原因；登记了却其实有效果会被反向报出来', async () => {
    const quiet = await auditButtons({
      state: '登记过',
      setup: setup('inert'),
      inert: [{ button: /没反应/, reason: '演示用' }],
    });
    expect(quiet.problems).toEqual([]);

    const wrong = await auditButtons({
      state: '登记错了',
      setup: setup('ok'),
      inert: [{ button: /加一/, reason: '它明明有效果' }],
    });
    expect(wrong.problems.map((p) => p.kind)).toEqual(['error']);
    expect(wrong.problems[0]!.message).toContain('请把它从 inert 里删掉');
  });

  it('已经处于选中状态的选项（当前标签页）点了不变不算问题，但会记录在案；别的选项点了必须切换', async () => {
    const report = await auditButtons({ state: '标签页', setup: setup('tabs') });
    expect(report.problems).toEqual([]);
    expect(report.skipped).toEqual(['button.tab「甲」']);
    expect(report.paths).toContain('button.tab「乙」');
    expect(isAlreadyActive(document.createElement('button'))).toBe(false);
    // 开关按钮的「已按下」不算：点了应该切换成另一态
    const pressed = document.createElement('button');
    pressed.setAttribute('aria-pressed', 'true');
    expect(isAlreadyActive(pressed)).toBe(false);
  });

  it('弹层里的按钮只把弹层关掉、别的什么都不做，被报出来（关掉弹层本身不算效果）', async () => {
    const report = await auditButtons({ state: '弹层', setup: setup('overlay') });
    const mine = report.problems.filter((p) => p.path.includes('→'));
    expect(mine.map((p) => p.path)).toEqual(['button.btn「打开菜单」 → button.menu-item「只是关掉菜单」']);
    expect(mine[0]!.message).toContain('除了把这个弹层关掉');
    // 真的做事的条目、对话框里做事的按钮都通过了；「取消」关掉对话框就算对
    expect(report.paths).toContain('button.btn「打开菜单」 → button.menu-item「真的做事」');
    expect(report.paths).toContain('button.btn「打开对话框」 → button.btn「取消」');
    expect(report.paths).toContain('button.btn「打开对话框」 → button.btn「确定」');
  });

  it('「取消」的豁免可以关掉，逐个验证时它也得和别的按钮一样有区别', async () => {
    const report = await auditButtons({ state: '弹层', setup: setup('overlay'), dismiss: [] });
    expect(report.problems.map((p) => p.path)).toEqual([
      'button.btn「打开菜单」 → button.menu-item「只是关掉菜单」',
      'button.btn「打开对话框」 → button.btn「取消」',
    ]);
  });

  it('对话框开着时只审计对话框里的按钮：遮罩后面的按钮用户点不到', async () => {
    const report = await auditButtons({ state: '对话框开着', setup: setup('covered') });
    expect(report.problems).toEqual([]);
    expect(report.paths).toEqual(['button.btn「取消」', 'button.btn「确定」']);
  });

  it('点击过程中的 console.error / warn 被报出来', async () => {
    const report = await auditButtons({ state: '会报错', setup: setup('noisy') });
    const output = report.problems.filter((p) => p.kind === 'output');
    expect(output).toHaveLength(1);
    expect(output[0]!.path).toContain('报错');
    expect(output[0]!.message).toBe('error：boom');
  });

  it('处理函数不存在（绑了也不生效）被报出来', async () => {
    // 写错函数名不会报错，只会让按钮安安静静地什么都不做 — 静态规则 handler-exists 也会抓到它
    const report = await auditButtons({ state: '处理函数不存在', setup: setup('broken') });
    const mine = report.problems.filter((p) => p.path.includes('坏了'));
    expect(mine.map((p) => p.kind)).toEqual(['no-effect']);
    expect(mine[0]!.message).toContain('事件没绑定或绑定了没生效');
  });

  it('失败路径上预期出现的输出可以登记（要写原因）', async () => {
    const report = await auditButtons({
      state: '失败路径',
      setup: setup('noisy'),
      // 这个按钮除了打日志什么也不做，所以两样都要登记
      inert: [{ button: /报错/, reason: '它只负责打一条日志' }],
      expectedOutput: [{ pattern: /^boom$/, reason: '这个按钮就是用来演示报错的' }],
    });
    expect(report.problems).toEqual([]);
    // 只登记输出、不登记 inert：它仍然是个没效果的按钮
    const half = await auditButtons({
      state: '失败路径',
      setup: setup('noisy'),
      expectedOutput: [{ pattern: /^boom$/, reason: '这个按钮就是用来演示报错的' }],
    });
    expect(half.problems.map((p) => p.kind)).toEqual(['no-effect']);
  });

  it('效果只发生在观察点里（mock 调用次数）也算有效果', async () => {
    let calls = 0;
    const report = await auditButtons({
      state: '观察点',
      setup: async () => {
        const { wrapper, capture } = mountAttached({
          template: '<button class="btn" id="only-probe">只调用外部接口</button>',
          setup() {
            return { ping: () => { calls++; } };
          },
        });
        // 按钮的处理函数只增加外部计数：DOM / store / emit 都不变，只有观察点能看到
        (wrapper.find('#only-probe').element as HTMLButtonElement).addEventListener('click', () => { calls++; });
        return { wrapper, capture, probes: { calls: () => calls } };
      },
    });
    expect(report.problems).toEqual([]);
    expect(report.paths).toHaveLength(1);
  });

  it('每次点击都从全新实例出发：前一个按钮的状态不会漏给后一个', async () => {
    const counts: number[] = [];
    const report = await auditButtons({
      state: '隔离',
      setup: async () => {
        const { wrapper, capture } = mountAttached(AuditHost, { props: { variant: 'ok' } });
        counts.push(Number((wrapper.find('[data-count]').element as HTMLElement).textContent));
        return { wrapper, capture };
      },
    });
    expect(report.problems).toEqual([]);
    // 每次挂载时计数都从 0 开始
    expect(counts.length).toBeGreaterThan(3);
    expect(new Set(counts)).toEqual(new Set([0]));
  });
});
