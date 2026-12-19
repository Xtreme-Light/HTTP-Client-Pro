import type { Pinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import { describeElement, settle, unmountAll, type ConsoleRecord } from './mount';

/**
 * 运行时审计：真的把每个按钮点一遍，验证「点了有效果」且「console 没有报错 / 警告」。
 *
 * 静态规则能看出「按钮有没有绑事件、函数名写没写错」，但看不出「绑了却什么都没做」。
 * 这里对每个可用的按钮：全新挂载 → 记录快照 → 点击 → 再记录快照，必须至少有一处变化：
 *   DOM、Pinia 状态、组件 emit 的事件、焦点元素、以及用例登记的观察点（mock 调用次数等）。
 * 按钮打开的新一层（右键菜单、对话框）里的按钮会递归审计。在弹层里，「把弹层关掉」本身不算效果：
 * 会先按一次 Esc 关掉弹层记下参照快照，点完按钮后的界面如果和参照一模一样，说明这个按钮什么都没做。
 *
 * 每个按钮都从全新的实例出发，互不污染；一个按钮点出问题不会影响其它按钮的审计。
 */

/**
 * 会当作「按钮」审计的元素：原生按钮，以及用 role 承担按钮 / 菜单项 / 标签页 / 选项 / 树节点角色的元素
 * （它们的点击处理函数同样可能没绑定或没生效）。
 */
export const BUTTON_SELECTOR =
  'button, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="radio"], [role="option"], [role="treeitem"]';

export interface AuditSession {
  wrapper: VueWrapper<any>;
  /** 这次挂载期间的 console / Vue 输出（mountAttached 的返回值里有） */
  capture: { records: ConsoleRecord[] };
  /** 这次挂载用的 Pinia：用例里要读 store 时用（注意挂载对话框宿主不会更换它） */
  pinia?: Pinia;
  /**
   * 额外的「有没有效果」观察点：mock 调用次数、挂在 wrapper 之外的 DOM、
   * documentElement 上的样式等快照默认看不到的东西。
   */
  probes?: Record<string, () => unknown>;
}

export interface AuditOptions {
  /** 被审计的界面状态名，用在失败信息里 */
  state: string;
  /** 挂一个全新的实例并进入待审计的状态 */
  setup: () => Promise<AuditSession> | AuditSession;
  /** 这个状态下本来就不该有效果的按钮（比如「单击等双击」），每条写明原因 */
  inert?: { button: RegExp; reason: string }[];
  /** 这条失败路径上预期会出现的输出，每条写明原因 */
  expectedOutput?: ExpectedOutput[];
  /**
   * 弹层里点了「只是把弹层关掉」也算正确的按钮。缺省只有「取消」（DISMISS_BUTTONS）—
   * 它和按 Esc 关掉对话框是一回事。只有关闭按钮的查看类对话框在这里补上；
   * 传 [] 可以关掉这个豁免，逐个验证对话框里的每个按钮。
   */
  dismiss?: DismissRule[];
  /** 按钮打开的新一层里还有按钮时继续审计，最多层数 */
  maxDepth?: number;
  /**
   * 只审计匹配这个选择器的按钮（以及它们点开的新一层）。界面已经处在某个状态——比如右键菜单开着——
   * 而只想检查这个菜单里的条目时用，不必把整页的按钮再点一遍。
   */
  scope?: string;
  /**
   * 每点一个按钮就回调一次点击前后的快照。排查「这个按钮为什么被判成有效果 / 没效果」时用：
   * 对比两份快照的第一处差异，就知道是哪个观察点在变。
   */
  trace?: (entry: { path: string; before: string; after: string; reference: string | null }) => void;
}

/** 失败路径上允许出现的输出：比如文件读取失败时留给排查用的一条 console.error，必须写明原因 */
export interface ExpectedOutput {
  pattern: RegExp;
  reason: string;
}

export type ProblemKind = 'no-effect' | 'output' | 'error';

export interface AuditProblem {
  /** 从初始状态到这个按钮的点击路径：「右键菜单 → 保存」 */
  path: string;
  kind: ProblemKind;
  message: string;
}

export interface AuditReport {
  state: string;
  problems: AuditProblem[];
  /**
   * 点了之后什么都不变、但这本来就是正确行为的按钮（当前标签页、当前设置分区…）。
   * 只记录不判失败；同一个按钮在「不是当前项」的状态下照样要接受审计。
   */
  skipped: string[];
  /** 一共点了多少次（每个按钮至少一次，路径上的重复点击也计入） */
  clicks: number;
  /** 审计过的按钮路径 */
  paths: string[];
}

const SERIALIZER = (_key: string, value: unknown) =>
  value instanceof Set ? [...value] : value instanceof Map ? [...value] : value;

/**
 * 组件自己 emit 的自定义事件数。@vue/test-utils 会把冒泡到组件根节点的原生 DOM 事件
 * 也记进 wrapper.emitted()——点任何一个按钮都会让「emitted 次数」增加，统计效果时必须排除，
 * 否则每个按钮都像「点了有效果」。
 * 不能按事件名排除：真实浏览器里一次点击除了 `click` 还会带出 `DOMActivate` 这类遗留事件
 * （happy-dom 里没有），按名单枚举会漏。原生事件的第一个参数一定是 Event 实例，按这个判断。
 */
/** 一次 emit 的参数是不是一个原生 DOM 事件（第一个参数是 Event 实例） */
function carriesNativeEvent(args: unknown): boolean {
  return Array.isArray(args) && args[0] instanceof Event;
}

function customEventCount(session: AuditSession): number {
  return Object.values(session.wrapper.emitted() ?? {}).reduce(
    (n, list) => n + list.filter((args) => !carriesNativeEvent(args)).length,
    0,
  );
}

/** 「关掉即可」的按钮：按文字匹配；when 用来把同名的按钮再限定一下（比如只豁免提示框里的「确定」） */
export interface DismissRule {
  button: RegExp;
  reason: string;
  when?: (button: Element) => boolean;
}

/** 缺省的「关掉即可」按钮：对话框里的「取消」 */
export const DISMISS_BUTTONS: DismissRule[] = [
  { button: /「取消」$/, reason: '取消就是关掉对话框，不做别的事' },
];

/** 整个对话框里只有这一个按钮（提示框）：看完关掉就是它的全部作用 */
export const onlyButtonOfDialog = (button: Element): boolean =>
  button.closest('.modal')?.querySelectorAll('button').length === 1;

/** 弹层的根元素：右键菜单、对话框 */
const OVERLAY_SELECTOR = '.menu, .modal-overlay';

/**
 * 模态框开着的时候，用户点不到它后面的按钮（被遮罩盖住）。几个对话框叠着时只有最上面那个能操作。
 * 右键菜单不挡操作 — 点别处只会把菜单关掉 — 所以不算。
 */
function interactiveScope(): Element | null {
  const modals = document.querySelectorAll('.modal-overlay');
  return modals.length > 0 ? modals[modals.length - 1]! : null;
}

function overlayOf(el: Element): Element | null {
  return el.closest(OVERLAY_SELECTOR);
}

/**
 * 按 Esc 关掉一个弹层（不触发里面任何按钮的动作）。返回是否真的关掉了 —
 * 关不掉的弹层（比如下载中不许关闭）就没有参照，退回只比较点击前后的基本规则。
 */
async function dismissOverlay(overlay: Element): Promise<boolean> {
  const active = document.activeElement;
  const targets = [
    active instanceof Element && overlay.contains(active) ? active : null,
    overlay,
    overlay.firstElementChild,
  ];
  for (const target of targets) {
    if (!target) continue;
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    // 界面更新是异步的：等渲染完再看弹层还在不在
    await settle();
    if (!overlay.isConnected) return true;
  }
  return false;
}

/** 最多等多少轮事件循环；每轮是「清空微任务 + 一个宏任务」 */
const MAX_SETTLE_ROUNDS = 12;
/** 连续几轮快照都没变才算稳定 */
const STABLE_ROUNDS = 2;

export function enabledButtons(): Element[] {
  return [...document.querySelectorAll(BUTTON_SELECTOR)].filter(
    (el) => !(el instanceof HTMLButtonElement && el.disabled) && el.getAttribute('aria-disabled') !== 'true',
  );
}

/**
 * 已经处于「选中 / 当前」状态的选项：当前标签页、当前设置分区、已选中的单选项。
 * 再点一次本来就不会有任何变化。aria-pressed 不算 — 开关按钮点了应该切换成另一态。
 */
export function isAlreadyActive(el: Element): boolean {
  return (
    el.getAttribute('aria-selected') === 'true' ||
    el.getAttribute('aria-checked') === 'true' ||
    (el.hasAttribute('aria-current') && el.getAttribute('aria-current') !== 'false')
  );
}

/** 一份能比较的快照：有任何一处不同就算「点击有效果」 */
function snapshot(session: AuditSession): string {
  const app = (session.wrapper.vm as { $?: { appContext: { config: { globalProperties: Record<string, unknown> } } } }).$;
  const pinia = app?.appContext.config.globalProperties.$pinia as { state: { value: unknown } } | undefined;
  const emitted = customEventCount(session);
  return JSON.stringify(
    [
      document.body.innerHTML,
      pinia ? JSON.stringify(pinia.state.value, SERIALIZER) : null,
      // 落到 localStorage 的也是状态：「忽略此版本」「排序方式」这类按钮只改这里
      localStorage.length ? JSON.stringify(Object.entries(localStorage)) : null,
      emitted,
      document.activeElement ? describeElement(document.activeElement) : null,
      ...Object.values(session.probes ?? {}).map((read) => {
        const value = read();
        return typeof value === 'string' ? value : JSON.stringify(value, SERIALIZER);
      }),
    ],
    SERIALIZER,
  );
}

/**
 * 等界面稳定下来再比较快照。只等固定的一拍不够：有的按钮要经过「保存 → 关菜单 → 弹提示」
 * 好几跳异步操作才见效，等少了会把有效果的按钮误判成没效果。
 */
async function settleStable(read: () => string): Promise<void> {
  let last = read();
  let stable = 0;
  for (let round = 0; round < MAX_SETTLE_ROUNDS && stable < STABLE_ROUNDS; round++) {
    await settle();
    const now = read();
    stable = now === last ? stable + 1 : 0;
    last = now;
  }
}

/** 参照快照来自另一次挂载，里面记下的时间戳（打开时间、修改时间…）必然不同，比较时抹平 */
const eraseTimestamps = (snapshot: string): string => snapshot.replace(/\b1\d{12}\b/g, '<time>');

/**
 * CodeMirror 的样式类名是挂载时按全局计数器生成的（ͼp、ͼq…），每挂一次都不一样。
 * 不抹掉的话「点击后的界面」和「按 Esc 关掉后的参照」永远不相等，
 * 「只是把弹层关掉不算效果」这条规则就永远不会触发。
 */
const eraseGeneratedClasses = (snapshot: string): string => snapshot.replace(/ͼ[0-9a-z]+/g, 'ͼ');

function click(el: Element): void {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
}

export async function auditButtons(options: AuditOptions): Promise<AuditReport> {
  const maxDepth = options.maxDepth ?? 5;
  const dismiss = options.dismiss ?? DISMISS_BUTTONS;
  const problems = new Map<string, AuditProblem>();
  const skipped = new Set<string>();
  const paths: string[] = [];
  /** 弹层被 Esc 关掉之后的参照快照，按「到达这个弹层的路径」缓存 */
  const dismissedSnapshots = new Map<string, string | null>();
  let clicks = 0;

  const add = (path: string, kind: ProblemKind, message: string) => {
    if (!problems.has(`${kind}:${path}:${message}`)) {
      problems.set(`${kind}:${path}:${message}`, { path, kind, message });
    }
  };

  /** 全新挂载并重放到 path 描述的状态；返回这一层新出现的按钮 */
  async function replay(path: number[]) {
    unmountAll();
    const session = await options.setup();
    await settleStable(() => snapshot(session));
    // 见过的按钮：初始状态的全部按钮 + 路径上每一层的按钮。还没见过的就是「点开后新出现的那一层」
    const seen = new Set<Element>();
    const labels: string[] = [];
    const newLayer = () => {
      const scope = interactiveScope();
      const all = enabledButtons();
      // 被遮罩盖住的按钮当作已经见过：对话框关掉后它们露出来，不算「新出现的一层」
      if (scope) for (const b of all) if (!scope.contains(b)) seen.add(b);
      return all.filter((b) => {
        // 只审计 scope 匹配的按钮：其余的也当作见过，免得之后被算成「点开的新一层」
        if (path.length === 0 && options.scope && !b.matches(options.scope)) {
          seen.add(b);
          return false;
        }
        return !seen.has(b);
      });
    };
    for (const index of path) {
      const layer = newLayer();
      for (const b of layer) seen.add(b);
      const target = layer[index];
      if (!target) throw new Error(`审计路径无法重放：${labels.join(' → ')} 之后没有第 ${index + 1} 个按钮`);
      labels.push(describeElement(target));
      click(target);
      clicks++;
      await settleStable(() => snapshot(session));
    }
    return { session, seen, labels, layer: newLayer() };
  }

  /** 重放到这条路径，按 Esc 关掉目标按钮所在的弹层，返回关掉之后的快照（关不掉返回 null） */
  async function dismissedSnapshot(path: number[], index: number): Promise<string | null> {
    const probe = await replay(path);
    const overlay = overlayOf(probe.layer[index] ?? document.body);
    if (!overlay) return null;
    const key = `${path.join(',')}|${[...document.querySelectorAll(OVERLAY_SELECTOR)].indexOf(overlay)}`;
    if (dismissedSnapshots.has(key)) return dismissedSnapshots.get(key)!;
    let result: string | null = null;
    if (await dismissOverlay(overlay)) {
      await settleStable(() => snapshot(probe.session));
      result = snapshot(probe.session);
    }
    dismissedSnapshots.set(key, result);
    return result;
  }

  async function explore(path: number[], trail: string[], depth: number): Promise<void> {
    const { layer } = await replay(path);
    for (let index = 0; index < layer.length; index++) {
      const trial = await replay(path);
      const button = trial.layer[index];
      if (!button) continue;
      const label = describeElement(button);
      const where = [...trial.labels, label].join(' → ');
      paths.push(where);

      const before = snapshot(trial.session);
      click(button);
      clicks++;
      await settleStable(() => snapshot(trial.session));
      const after = snapshot(trial.session);

      // 这个按钮点开了新的一层（菜单 / 对话框）才继续往下审计。
      // 必须先算：下面的参照快照会重新挂载，把眼前这份界面换掉
      const scope = interactiveScope();
      const opened = enabledButtons().filter(
        (b) => !trial.seen.has(b) && !trial.layer.includes(b) && (!scope || scope.contains(b)),
      );

      const inert = options.inert?.find((x) => x.button.test(label));
      if (before === after) {
        if (isAlreadyActive(button)) {
          skipped.add(where);
        } else if (!inert) {
          add(
            where,
            'no-effect',
            '点击后什么都没变：DOM、store、emit 的事件、焦点、登记的观察点全部与点击前相同（事件没绑定或绑定了没生效）。',
          );
        }
      } else if (inert) {
        add(where, 'error', `登记为「无效果」（${inert.reason}），但点击后确实有变化：请把它从 inert 里删掉。`);
      } else if (overlayOf(button) && !isAlreadyActive(button)) {
        // 弹层里的按钮（不管是点出来的还是进入这个状态时就开着的）：关掉弹层本身不算效果，
        // 必须和「按 Esc 关掉它」有区别。不在弹层里的按钮没有「关掉」这一说，只按基本规则判断
        const reference = await dismissedSnapshot(path, index);
        const justDismiss = dismiss.some((x) => x.button.test(label) && (!x.when || x.when(button)));
        options.trace?.({ path: where, before, after, reference });
        const normalize = (text: string): string => eraseGeneratedClasses(eraseTimestamps(text));
        if (reference !== null && normalize(reference) === normalize(after) && !justDismiss) {
          add(
            where,
            'no-effect',
            '点击后除了把这个弹层关掉，什么都没发生（和直接按 Esc 关掉它完全一样）：事件没绑定或绑定了没生效。',
          );
        }
      }

      for (const record of trial.session.capture.records) {
        const expected = options.expectedOutput?.find((x) => x.pattern.test(record.text));
        if (!expected) {
          add(where, 'output', `${record.level}：${record.text}`);
        }
      }

      if (opened.length > 0 && depth + 1 < maxDepth) {
        await explore([...path, index], [...trial.labels, label], depth + 1);
      }
    }
  }

  await explore([], [], 0);
  unmountAll();

  return { state: options.state, problems: [...problems.values()], skipped: [...skipped], clicks, paths };
}

/** 只检查「进入这个状态的过程里 console 没有报错 / 警告」（没有按钮可点、或按钮由别的用例覆盖时用） */
export async function auditOutputOnly(options: Omit<AuditOptions, 'inert'>): Promise<AuditProblem[]> {
  const report = await auditButtons({ ...options, maxDepth: 0 });
  return report.problems.filter((p) => p.kind === 'output');
}

/** 观察点：若干 mock 的调用次数。按钮只调用了外部接口（窗口控制、重新执行、剪贴板…）时，效果只在这里看得到 */
export const mockCalls =
  (...mocks: Array<{ mock: { calls: unknown[] } }>) =>
  (): number[] =>
    mocks.map((m) => m.mock.calls.length);

/** 把问题列表格式化成断言信息 */
export function formatProblems(problems: AuditProblem[]): string {
  if (problems.length === 0) return '';
  return `发现 ${problems.length} 个问题：\n${problems.map((p) => `  [${p.kind}] ${p.path}\n      ${p.message}`).join('\n')}`;
}
