/**
 * 浏览器里的界面规则。happy-dom 没有布局引擎，量不了东西；这里在真实 Chrome 里对当前页面做检查：
 *
 *   overlap       元素重叠：文字、按钮、原生控件两两之间不该有交集
 *   clipped       可点的元素被裁切：被视口或 overflow: hidden 的容器切掉一块
 *   out-of-view   悬浮层（右键菜单、对话框）没有完整落在视口里
 *   text-clip     文字被裁切却没有省略号，用户不知道后面还有内容
 *   overflow      整个页面出现横向滚动
 *   small-target  可点的元素小于 24×24
 *   unreachable   可点的元素点不到（中心点被别的东西盖住）
 *
 * 「看得见的范围」= 祖先裁切之后，再扣掉盖在上面的钉住的条（pinnedBars）：吸顶的表头、吸底的操作栏
 * 盖住的那部分等同于滚出了可视区，滚一下就露出来。
 *
 * 例外统一写在 src/test/ui-allowlist.ts（按选择器）或元素上的 data-ui-* 属性里，每条带原因。
 */
import { UI_CLIP_ALLOWLIST, UI_OVERLAP_ALLOWLIST, UI_TARGET_ALLOWLIST } from '../ui-allowlist';
import { describeElement } from '../mount';

export type LayoutProblemKind =
  | 'overlap'
  | 'clipped'
  | 'out-of-view'
  | 'text-clip'
  | 'overflow'
  | 'small-target'
  | 'unreachable'
  | 'console';

export interface LayoutProblem {
  kind: LayoutProblemKind;
  message: string;
}

/** 可点的元素（原生控件、带交互角色的元素、 label） */
export const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="treeitem"]',
  '[role="radio"]',
  '[role="option"]',
  'label',
].join(',');

/** 悬浮层的根：右键菜单、对话框 */
const OVERLAY_SELECTOR = '.menu, .modal-overlay';
/** 最小的点击目标边长 */
export const MIN_TARGET = 24;
/** 重叠超过 1px、且不小于较小者面积的 2% 才算数（亚像素和描边误差不算） */
const OVERLAP_PX = 1;
const OVERLAP_RATIO = 0.02;

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface Atom {
  /** 元素原子 */
  el?: Element;
  /** 文本原子（不在任何可点元素里的文字） */
  text?: Text;
  rect: Rect;
  /** 整个元素的矩形（不含祖先裁切），量尺寸用 */
  full: Rect;
  label: string;
  interactive: boolean;
  /** 被哪一层裁切过：viewport（视口）、scroll（可滚动容器）、hidden（不可滚动） */
  clippedBy: Set<'viewport' | 'scroll' | 'hidden'>;
}

let styleCache = new Map<Element, CSSStyleDeclaration>();
const styleOf = (el: Element): CSSStyleDeclaration => {
  let style = styleCache.get(el);
  if (!style) {
    style = getComputedStyle(el);
    styleCache.set(el, style);
  }
  return style;
};

/** overflow 的四种基本形态；其它值（clip、overlay 等过时写法）一律按 hidden 算 */
const overflowKind = (value: string): 'visible' | 'scroll' | 'hidden' | 'auto' =>
  value === 'visible' ? 'visible' : value === 'scroll' ? 'scroll' : value === 'auto' || value === 'overlay' ? 'auto' : 'hidden';

/** 看不见的元素：不占位的、隐藏的、透明的、被裁到看不见的（读屏软件专用的文字就是这样藏起来的） */
function isInvisible(el: Element): boolean {
  const style = styleOf(el);
  return (
    style.display === 'none' ||
    style.visibility !== 'visible' ||
    style.opacity === '0' ||
    (style.clipPath !== '' && style.clipPath !== 'none') ||
    (style.clip !== '' && style.clip !== 'auto')
  );
}

/**
 * 一个矩形经过所有祖先裁切、再落到视口里之后，实际看得见的部分。
 * 顺带记下是被谁裁的。完全看不见返回 null。
 */
function visibleRect(rect: Rect, el: Element | null): { rect: Rect | null; clippedBy: Set<'viewport' | 'scroll' | 'hidden'> } {
  const clippedBy = new Set<'viewport' | 'scroll' | 'hidden'>();
  let { left, top, right, bottom } = rect;
  // 亚像素的舍入误差不算裁切：某一侧至少少了一整个像素才算
  const CLIP_TOLERANCE = 1;
  const apply = (l: number, t: number, r: number, b: number, how: 'viewport' | 'scroll' | 'hidden'): void => {
    // 四个方向里被切掉最多的那个（不裁切的方向是 ±Infinity，不算）
    const diff = (n: number): number => (Number.isFinite(n) ? n : 0);
    const cut = Math.max(diff(l - left), diff(t - top), diff(right - r), diff(bottom - b));
    left = Math.max(left, l);
    top = Math.max(top, t);
    right = Math.min(right, r);
    bottom = Math.min(bottom, b);
    if (cut >= CLIP_TOLERANCE) clippedBy.add(how);
  };
  // 悬浮层（菜单、对话框）是 position: fixed 的，以视口为基准，不会被祖先的 overflow 裁切 —
  // 哪怕它渲染在一个 overflow: hidden 的面板里面
  if (el && styleOf(el).position === 'fixed') {
    return visibleRect(rect, null);
  }
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const style = styleOf(p);
    const x = overflowKind(style.overflowX);
    const y = overflowKind(style.overflowY);
    const fixed = style.position === 'fixed';
    if (x === 'visible' && y === 'visible') {
      if (fixed) break;
      continue;
    }
    const box = p.getBoundingClientRect();
    // 只在被裁切的方向上收
    const l = x === 'visible' ? -Infinity : box.left;
    const r = x === 'visible' ? Infinity : box.right;
    const t = y === 'visible' ? -Infinity : box.top;
    const b = y === 'visible' ? Infinity : box.bottom;
    const how = x === 'scroll' || x === 'auto' || y === 'scroll' || y === 'auto' ? 'scroll' : 'hidden';
    apply(l, t, r, b, how);
    if (fixed) break;
  }
  apply(0, 0, window.innerWidth, window.innerHeight, 'viewport');
  if (right - left < 0.5 || bottom - top < 0.5) return { rect: null, clippedBy };
  return {
    rect: { left, top, right, bottom, width: right - left, height: bottom - top },
    clippedBy,
  };
}

const toRect = (r: DOMRect): Rect => ({
  left: r.left,
  top: r.top,
  right: r.right,
  bottom: r.bottom,
  width: r.width,
  height: r.height,
});

/** 最近的滚动祖先（overflow 是 auto / scroll 的那一个）；没有就是整个页面在滚 */
function scrollParentOf(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const style = styleOf(p);
    const x = overflowKind(style.overflowX);
    const y = overflowKind(style.overflowY);
    if (x === 'auto' || x === 'scroll' || y === 'auto' || y === 'scroll') return p as HTMLElement;
  }
  return null;
}

/** 钉在滚动区边缘的条（吸顶的表头、吸底的操作栏）必须给同一滚动区至少留出这么多看得见的地方 */
const PINNED_FREE = MIN_TARGET * 3;

/**
 * 当前页面上「钉住的条」：position: sticky，而且真给它所在的滚动区留出了足够的地方。
 * 盖得比 PINNED_FREE 还多的不是条，是一堵墙——不登记，下面照常按重叠 / 点不到报。
 */
function pinnedBars(): { el: HTMLElement; scroller: HTMLElement | null; rect: Rect }[] {
  const bars: { el: HTMLElement; scroller: HTMLElement | null; rect: Rect }[] = [];
  for (const el of document.querySelectorAll<HTMLElement>('*')) {
    if (styleOf(el).position !== 'sticky' || isInvisible(el)) continue;
    const scroller = scrollParentOf(el);
    const rect = toRect(el.getBoundingClientRect());
    const port = scroller ? scroller.getBoundingClientRect().height : window.innerHeight;
    if (port - rect.height < PINNED_FREE) continue;
    bars.push({ el, scroller, rect });
  }
  return bars;
}

/**
 * 原子看得见的范围，再扣掉盖在它上面的钉住的条：被盖住的那部分等同于滚出了可视区（滚一下就露出来），
 * 不算重叠，也不算点不到。条自己的内容不受影响；整块都被盖住时看不见了（返回 null）。
 */
function clipByPinned(
  rect: Rect,
  el: Element | null,
  bars: ReturnType<typeof pinnedBars>,
): { rect: Rect | null; covered: boolean } {
  let { left, top, right, bottom } = rect;
  let covered = false;
  for (const bar of bars) {
    // 条里面的东西本来就是跟着条走的
    if (!el || bar.el.contains(el)) continue;
    // 条只管它自己那个滚动区里的内容
    if (bar.scroller && !bar.scroller.contains(el)) continue;
    const r = bar.rect;
    if (r.right <= left || r.left >= right || r.bottom <= top || r.top >= bottom) continue;
    if (r.top <= top && r.bottom > top) {
      top = r.bottom;
      covered = true;
    } else if (r.bottom >= bottom && r.top < bottom) {
      bottom = r.top;
      covered = true;
    }
  }
  if (!covered) return { rect, covered: false };
  if (right - left < 0.5 || bottom - top < 0.5) return { rect: null, covered: true };
  return { rect: { left, top, right, bottom, width: right - left, height: bottom - top }, covered: true };
}

const scopeOf = (el: Element | null): Element | null => el?.closest(OVERLAY_SELECTOR) ?? null;

const elementOf = (atom: Atom): Element | null => atom.el ?? atom.text?.parentElement ?? null;

type SelectorException = { selector: string };

/** 可以写在元素上的例外属性，与三条规则一一对应 */
const ATTRIBUTE_EXCEPTIONS = {
  overlap: 'data-ui-allow-overlap',
  'text-clip': 'data-ui-allow-clip',
  'small-target': 'data-ui-small-target',
} as const;

/** 真的挡住过问题的例外：选择器清单里的选择器，或 `属性="原因"` */
const usedExceptions = new Set<string>();

/** 检查时在页面上见到过的 data-ui-* 例外属性（`属性="原因"`） */
const seenAttributeExceptions = new Set<string>();

/** 把元素（或它祖先）上的例外属性记成「出现过」 */
function noteAttributeExceptions(root: Element): void {
  for (const name of Object.values(ATTRIBUTE_EXCEPTIONS)) {
    for (const el of root.querySelectorAll<HTMLElement>(`[${name}]`)) {
      seenAttributeExceptions.add(`${name}="${el.getAttribute(name)}"`);
    }
  }
}

/**
 * 这几个元素里第一个适用的例外：选择器清单里的选择器，或元素（及其祖先）上的例外属性。
 * 只在确认真的有问题之后才调用——这样「用过」才等于「确实挡住过一个问题」。
 */
function exceptionFor(
  kind: keyof typeof ATTRIBUTE_EXCEPTIONS,
  allow: readonly SelectorException[],
  ...els: (Element | null)[]
): string | null {
  for (const el of els) {
    if (!el) continue;
    const bySelector = allow.find((x) => el.matches(x.selector))?.selector;
    if (bySelector) return bySelector;
    const name = ATTRIBUTE_EXCEPTIONS[kind];
    const holder = el.closest(`[${name}]`);
    if (holder) return `${name}="${holder.getAttribute(name)}"`;
  }
  return null;
}

/**
 * 过期的例外：声明过（在选择器清单里，或作为属性出现在界面上），但从没挡住过任何问题。
 * 问题修好了却忘了删的例外，会把以后新出现的同类问题一起放过去。
 */
export function auditLayoutRuns(): number {
  return auditRuns;
}

export function staleUiExceptions(): string[] {
  const declared = [...UI_OVERLAP_ALLOWLIST, ...UI_CLIP_ALLOWLIST, ...UI_TARGET_ALLOWLIST].map((x) => x.selector);
  return [...new Set([...declared, ...seenAttributeExceptions])].filter((key) => !usedExceptions.has(key));
}

/** 收集页面上所有看得见的「原子」：可点的元素，以及不属于任何可点元素的文字 */
function collectAtoms(): Atom[] {
  styleCache = new Map();
  const atoms: Atom[] = [];
  const body = document.body;
  const bars = pinnedBars();

  for (const el of document.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)) {
    if (el.closest('svg') || isInvisible(el)) continue;
    const full = toRect(el.getBoundingClientRect());
    if (full.width < 0.5 || full.height < 0.5) continue;
    let { rect, clippedBy } = visibleRect(full, el);
    if (!rect) continue;
    const pinned = clipByPinned(rect, el, bars);
    if (pinned.covered) {
      if (!pinned.rect) continue;
      rect = pinned.rect;
      clippedBy.add('scroll');
    }
    atoms.push({ el, rect, full, clippedBy, label: describeElement(el), interactive: true });
  }

  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const parent = text.parentElement;
    // 可点元素里的文字归那个元素管（按钮的矩形就是它文字的矩形）；图标、样式表里的不算
    if (!parent || !text.nodeValue?.trim() || parent.closest('svg, script, style')) continue;
    if (parent.closest(INTERACTIVE_SELECTOR)) continue;
    if (isInvisible(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const r of range.getClientRects()) {
      const full = toRect(r);
      if (full.width < 1 || full.height < 1) continue;
      let { rect, clippedBy } = visibleRect(full, parent);
      if (!rect) continue;
      const pinned = clipByPinned(rect, parent, bars);
      if (pinned.covered) {
        if (!pinned.rect) continue;
        rect = pinned.rect;
        clippedBy.add('scroll');
      }
      atoms.push({ text, rect, full, clippedBy, label: `文字「${text.nodeValue!.trim().replace(/\s+/g, ' ').slice(0, 24)}」`, interactive: false });
    }
  }
  return atoms;
}

/** 两个原子是不是嵌套关系（按钮和它里面的图标、一行文字和这行的容器） */
function nested(a: Atom, b: Atom): boolean {
  if (a.el && b.el) return a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el);
  const ea = elementOf(a);
  const eb = elementOf(b);
  if (!ea || !eb) return false;
  return ea === eb || ea.contains(eb) || eb.contains(ea);
}

/** 一个在悬浮层里、另一个不在同一个悬浮层里：菜单和对话框本来就要盖在别的内容上 */
function separatedByOverlay(a: Atom, b: Atom): boolean {
  const sa = scopeOf(elementOf(a));
  const sb = scopeOf(elementOf(b));
  return sa !== sb && (sa !== null || sb !== null);
}

const isDisabled = (el: Element): boolean =>
  (el instanceof HTMLButtonElement && el.disabled) || el.getAttribute('aria-disabled') === 'true';

export interface AuditOptions {
  /** 只检查这一棵子树（缺省整页） */
  root?: Element;
}

/** 这个模块里 auditLayout 被调用过几次（过期自检要知道场景到底跑没跑） */
let auditRuns = 0;

export function auditLayout(options: AuditOptions = {}): LayoutProblem[] {
  auditRuns += 1;
  const root = options.root ?? document.body;
  const problems: LayoutProblem[] = [];
  const inScope = (atom: Atom): boolean => root.contains(elementOf(atom));
  const atoms = collectAtoms().filter(inScope);
  noteAttributeExceptions(root);

  /* ---------------- 元素重叠 ---------------- */
  for (let i = 0; i < atoms.length; i++) {
    for (let j = i + 1; j < atoms.length; j++) {
      const a = atoms[i]!;
      const b = atoms[j]!;
      if (nested(a, b) || separatedByOverlay(a, b)) continue;
      const w = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const h = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (w <= OVERLAP_PX || h <= OVERLAP_PX) continue;
      const smaller = Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height);
      if (w * h < smaller * OVERLAP_RATIO) continue;
      const exception = exceptionFor('overlap', UI_OVERLAP_ALLOWLIST, elementOf(a), elementOf(b));
      if (exception) {
        usedExceptions.add(exception);
        continue;
      }
      problems.push({ kind: 'overlap', message: `${a.label} 与 ${b.label} 重叠 ${w.toFixed(0)}×${h.toFixed(0)}px` });
    }
  }

  /* ---------------- 悬浮层完整落在视口里 ---------------- */
  for (const overlay of document.querySelectorAll<HTMLElement>('.menu, .modal')) {
    if (isInvisible(overlay) || !root.contains(overlay)) continue;
    const r = overlay.getBoundingClientRect();
    const cut: string[] = [];
    if (r.left < -0.5) cut.push(`左侧超出 ${(-r.left).toFixed(0)}px`);
    if (r.top < -0.5) cut.push(`上方超出 ${(-r.top).toFixed(0)}px`);
    if (r.right > window.innerWidth + 0.5) cut.push(`右侧超出 ${(r.right - window.innerWidth).toFixed(0)}px`);
    if (r.bottom > window.innerHeight + 0.5) cut.push(`下方超出 ${(r.bottom - window.innerHeight).toFixed(0)}px`);
    if (cut.length > 0) {
      problems.push({ kind: 'out-of-view', message: `${describeElement(overlay)} 没有完整落在视口里：${cut.join('、')}` });
    }
  }

  /* ---------------- 对话框的遮罩盖住整个窗口 ----------------
   * 对话框渲染在某个面板里面（那块面板有自己的层叠上下文时，遮罩就可能压不住旁边的面板），
   * 所以真去点窗口四周和中间，确认点到的是遮罩而不是它后面的东西 */
  for (const overlay of document.querySelectorAll<HTMLElement>('.modal-overlay')) {
    if (isInvisible(overlay) || !root.contains(overlay)) continue;
    const gaps: string[] = [];
    for (const fx of [0, 0.25, 0.5, 0.75, 1]) {
      for (const fy of [0, 0.5, 1]) {
        const x = Math.round(fx * (window.innerWidth - 1));
        const y = Math.round(fy * (window.innerHeight - 1));
        const hit = document.elementFromPoint(x, y);
        if (hit && !overlay.contains(hit)) gaps.push(`(${x}, ${y}) 点到的是 ${describeElement(hit)}`);
      }
    }
    if (gaps.length > 0) {
      problems.push({ kind: 'unreachable', message: `对话框的遮罩没有盖住整个窗口：${gaps.slice(0, 3).join('；')}` });
    }
  }

  /* ---------------- 文字被裁切要有省略号 ---------------- */
  for (const el of document.querySelectorAll<HTMLElement>('*')) {
    if (!root.contains(el) || el.closest('svg') || !el.textContent?.trim() || isInvisible(el)) continue;
    const style = styleOf(el);
    const hidesX = overflowKind(style.overflowX) === 'hidden';
    const hidesY = overflowKind(style.overflowY) === 'hidden';
    if (!hidesX && !hidesY) continue;
    const cutX = hidesX && el.scrollWidth > el.clientWidth + 1;
    const cutY = hidesY && el.scrollHeight > el.clientHeight + 1;
    if (!cutX && !cutY) continue;
    const hasEllipsis = style.textOverflow === 'ellipsis';
    if (cutX && hasEllipsis && style.whiteSpace === 'nowrap') continue;
    const exception = exceptionFor('text-clip', UI_CLIP_ALLOWLIST, el);
    if (exception) {
      usedExceptions.add(exception);
      continue;
    }
    problems.push({
      kind: 'text-clip',
      message: `${describeElement(el)} 的内容被裁切（${cutX ? '横向' : '纵向'}多出 ${Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)}px）但没有省略号`,
    });
  }

  /* ---------------- 整页不该横向滚动 ---------------- */
  const doc = document.documentElement;
  if (root === document.body && doc.scrollWidth > window.innerWidth + 1) {
    problems.push({ kind: 'overflow', message: `页面出现横向滚动：内容宽 ${doc.scrollWidth}px，视口宽 ${window.innerWidth}px` });
  }

  /* ---------------- 点击目标不能太小、不能被裁切、要点得到 ---------------- */
  const modal = scopeOf(document.querySelector('.modal-overlay'));
  for (const atom of atoms) {
    const el = atom.el;
    if (!el || !atom.interactive) continue;
    // 对话框开着时，遮罩后面的东西本来就点不到
    if (modal && !modal.contains(el)) continue;
    if (isDisabled(el)) continue;

    if (atom.full.width < MIN_TARGET || atom.full.height < MIN_TARGET) {
      // 盒子不够大时再量实际点得到的范围；1px 以内算达标（亚像素舍入）
      const size = effectiveSize(el, atom.rect);
      if (size.width < MIN_TARGET - 1 || size.height < MIN_TARGET - 1) {
        const exception = exceptionFor('small-target', UI_TARGET_ALLOWLIST, el);
        if (exception) usedExceptions.add(exception);
        else {
          problems.push({
            kind: 'small-target',
            message: `${atom.label} 只有 ${size.width.toFixed(0)}×${size.height.toFixed(0)}px 可点，小于 ${MIN_TARGET}×${MIN_TARGET}`,
          });
        }
      }
    }

    if (atom.clippedBy.has('viewport') || atom.clippedBy.has('hidden')) {
      const by = [...atom.clippedBy].join(' + ');
      problems.push({ kind: 'clipped', message: `${atom.label} 被裁切（${by}）：看得见的部分只有 ${atom.rect.width.toFixed(0)}×${atom.rect.height.toFixed(0)}px` });
    }

    const cx = (atom.rect.left + atom.rect.right) / 2;
    const cy = (atom.rect.top + atom.rect.bottom) / 2;
    const hit = document.elementFromPoint(cx, cy);
    if (hit && !el.contains(hit)) {
      // 被菜单盖住是菜单的本职；被别的东西盖住就是问题
      if (scopeOf(hit) && scopeOf(hit) !== scopeOf(el)) continue;
      // 分栏拖拽条是薄薄一条盖在滚动区边缘上：中心点落在条下的控件
      // 滚一下或拖一下分栏就露出来，与钉住的条同理，不算死按钮
      if (hit.closest('.splitpanes__splitter')) continue;
      problems.push({ kind: 'unreachable', message: `${atom.label} 的中心点被 ${describeElement(hit)} 挡住，点不到` });
    }
  }

  return problems;
}

/**
 * 实际点得到的范围：从中心向四周探，直到点不中为止。
 * 用 ::before 之类把可点范围撑大的元素，光看盒子的尺寸会低估它。
 */
function effectiveSize(el: Element, rect: Rect): { width: number; height: number } {
  const cx = (rect.left + rect.right) / 2;
  const cy = (rect.top + rect.bottom) / 2;
  const hits = (x: number, y: number): boolean => {
    const hit = document.elementFromPoint(x, y);
    return hit !== null && el.contains(hit);
  };
  const reach = (dx: number, dy: number): number => {
    let reached = 0;
    for (let step = 1; step <= 16; step += 0.5) {
      if (!hits(cx + dx * step, cy + dy * step) || !hits(cx - dx * step, cy - dy * step)) break;
      reached = step;
    }
    return reached;
  };
  return { width: 2 * reach(1, 0), height: 2 * reach(0, 1) };
}

/** 把问题列表格式化成断言信息 */
export function formatLayoutProblems(problems: LayoutProblem[]): string {
  if (problems.length === 0) return '';
  const order: LayoutProblemKind[] = ['console', 'overlap', 'clipped', 'out-of-view', 'text-clip', 'overflow', 'small-target', 'unreachable'];
  const sorted = [...problems].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return `发现 ${sorted.length} 个界面问题：\n${sorted.map((p) => `  [${p.kind}] ${p.message}`).join('\n')}`;
}

/** 等布局稳定：字体加载完、还在跑的动画和过渡都结束（入场动画会让元素暂时偏离原位）、再过两帧 */
export async function settleLayout(): Promise<void> {
  await document.fonts.ready;
  for (let round = 0; round < 10; round++) {
    // 无限循环的动画（转圈）等不到结束，跳过
    const running = document
      .getAnimations()
      .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
    if (running.length === 0) break;
    // 兜底：看不见的元素上的动画可能永远跑不完，最多等这么久
    await Promise.race([
      Promise.allSettled(running.map((a) => a.finished)),
      new Promise<void>((resolve) => setTimeout(resolve, 800)),
    ]);
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}
