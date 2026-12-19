/**
 * 界面静态规则引擎 — 不启动应用、不靠 AI，直接读源码找问题。
 *
 * 输入是 .vue / .css / .ts 的源码文本，输出是带行号的违规列表。规则本身是纯函数，
 * 所以每个规则都能用一小段「明知有问题」的源码验证它确实抓得住（见 rules.test.ts）。
 *
 * 例外一律走 src/test/ui-allowlist.ts，每条写明原因。
 */
import { compileScript, parse } from 'vue/compiler-sfc';

export type RuleId =
  | 'sfc-parse-error'
  | 'button-has-click'
  | 'handler-exists'
  | 'unresolved-component'
  | 'icon-button-name'
  | 'clickable-keyboard'
  | 'button-shared-class'
  | 'form-label'
  | 'css-color-literal'
  | 'css-transition-all'
  | 'css-z-index-token'
  | 'css-fixed-position'
  | 'css-focus-outline'
  | 'css-shared-redefine'
  | 'css-undefined-token'
  | 'native-dialog';

export interface Violation {
  rule: RuleId;
  file: string;
  /** 源文件行号（1-based）；定位不到时为 0 */
  line: number;
  message: string;
  /** 违规目标（类名 / 标识符 / 选择器），用于对照例外清单 */
  target?: string;
}

/** 全局上下文：已经在 global.css 与主题数据里定义的 CSS 自定义属性（不带 -- 前缀） */
export interface RuleContext {
  definedTokens: Iterable<string>;
}

/* ---------------- 模板 AST 的最小类型描述（compiler-core 的节点，只取用得到的字段） ---------------- */

const T_ELEMENT = 1;
const T_TEXT = 2;
const T_INTERPOLATION = 5;
const T_ATTRIBUTE = 6;
const T_DIRECTIVE = 7;

interface Loc {
  start: { line: number };
}
interface Prop {
  type: number;
  name: string;
  loc: Loc;
  /** 静态属性的值 */
  value?: { content: string } | null;
  /** 指令的参数（事件名 / 属性名）与表达式 */
  arg?: { content?: string } | null;
  exp?: { content?: string } | null;
}
interface TNode {
  type: number;
  tag?: string;
  props: Prop[];
  children: TNode[];
  loc: Loc;
  content?: string;
}

interface TemplateInfo {
  root: TNode;
}

function propList(node: TNode): Prop[] {
  return Array.isArray(node.props) ? node.props : [];
}

function staticAttr(node: TNode, name: string): string | undefined {
  const prop = propList(node).find((p) => p.type === T_ATTRIBUTE && p.name === name);
  return prop?.value?.content;
}

/** 静态属性或绑定（:name / v-bind:name） */
function attrSource(node: TNode, name: string): string | undefined {
  const directive = propList(node).find(
    (p) => p.type === T_DIRECTIVE && p.name === 'bind' && p.arg?.content === name,
  );
  return directive ? (directive.exp?.content ?? '') : staticAttr(node, name);
}

function hasAttr(node: TNode, name: string): boolean {
  return attrSource(node, name) !== undefined;
}

/** 事件监听（@event / v-on:event），event 为空串表示任意事件 */
function listeners(node: TNode, event: string): Prop[] {
  return propList(node).filter((p) => p.type === T_DIRECTIVE && p.name === 'on' && (event === '' || p.arg?.content === event));
}

function staticClasses(node: TNode): string[] {
  return (staticAttr(node, 'class') ?? '').split(/\s+/).filter(Boolean);
}

/** 静态 class 里的类名 + 绑定表达式里写成字符串字面量的类名（:class="['btn', cond && 'btn-primary']"） */
function classTokens(node: TNode): string[] {
  const bound = propList(node).find((p) => p.type === T_DIRECTIVE && p.name === 'bind' && p.arg?.content === 'class');
  const literals = [...(bound?.exp?.content ?? '').matchAll(/(['"])([a-z][\w-]*)\1/g)].map((m) => m[2]!);
  return [...staticClasses(node), ...literals];
}

/** 模板里这一节点会不会渲染出文字 / 插槽内容（决定按钮是否需要无障碍名称） */
function rendersText(node: TNode): boolean {
  if (node.type === T_TEXT) return (node.content ?? '').trim() !== '';
  if (node.type === T_INTERPOLATION) return true;
  if (node.tag === 'slot') return true;
  return (node.children ?? []).some(rendersText);
}

/** 遍历模板，带祖先链 */
function walk(node: TNode, ancestors: TNode[], visit: (node: TNode, ancestors: TNode[]) => void) {
  visit(node, ancestors);
  for (const child of node.children ?? []) {
    walk(child, [...ancestors, node], visit);
  }
}

/* ---------------- 共享外观：这些类只在 controls.css 里定义 ---------------- */

/** 按钮必须使用其中的一个（或在例外清单里说明原因） */
export const SHARED_BUTTON_CLASSES = ['btn', 'icon-btn', 'menu-item', 'tab', 'tab-select', 'link-btn'];

/** 组件的 <style> 不允许再选中这些类改外观 — 想调整请改 controls.css，让所有地方一起变 */
export const SHARED_CLASSES = [
  'btn', 'icon-btn', 'menu', 'menu-item', 'menu-sep', 'menu-label',
  'modal', 'modal-overlay', 'modal-title', 'modal-body', 'modal-text', 'modal-actions',
  'chip', 'tab', 'kbd',
  'field', 'field-label', 'field-hint', 'field-error', 'input', 'select', 'check-row',
  'panel-header', 'panel-title', 'section-title', 'empty-state', 'spinner', 'spinner-sm',
  'link-btn', 'truncate', 'sr-only', 'no-focus-ring',
];

/** 本身就能用键盘操作的元素 */
const NATIVELY_INTERACTIVE = new Set(['button', 'a', 'input', 'select', 'textarea', 'label', 'summary']);

const FORM_CONTROLS = new Set(['input', 'select', 'textarea']);

/* ---------------- CSS 文本工具 ---------------- */

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** 拆出「选择器 + 声明块」。嵌套的 @media / @keyframes 里层规则同样会被拆出来 */
function cssRules(css: string): { selector: string; body: string; index: number }[] {
  const out: { selector: string; body: string; index: number }[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    out.push({ selector: m[1]!, body: m[2]!, index: m.index + m[1]!.length });
  }
  return out;
}

/** 一条声明：属性名 + 值（值里不含 ; { }）+ 在声明块里的偏移 */
function declarations(body: string): { prop: string; value: string; offset: number }[] {
  const out: { prop: string; value: string; offset: number }[] = [];
  let offset = 0;
  for (const raw of body.split(';')) {
    const i = raw.indexOf(':');
    if (i !== -1) {
      const leading = raw.length - raw.trimStart().length;
      out.push({ prop: raw.slice(0, i).trim().toLowerCase(), value: raw.slice(i + 1).trim(), offset: offset + leading });
    }
    offset += raw.length + 1;
  }
  return out;
}

function lineOfIndex(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/* ---------------- 各条规则 ---------------- */

export function checkVueFile(source: string, filename: string, ctx: RuleContext): Violation[] {
  const violations: Violation[] = [];
  const add = (rule: RuleId, line: number, message: string, target?: string) => {
    violations.push({ rule, file: filename, line, message, target });
  };

  const { descriptor, errors } = parse(source, { filename });
  for (const error of errors) {
    add('sfc-parse-error', 0, `SFC 解析失败：${error.message}`);
  }
  if (errors.length) return violations;

  /* ---- 模板规则 ---- */
  const block = descriptor.template;
  const template: TemplateInfo | null =
    block && block.ast ? { root: block.ast as unknown as TNode } : null;

  if (template) {
    // SFC 解析出的节点位置就是源文件里的绝对行号
    const line = (node: TNode) => node.loc.start.line;

    // 表单标签：<label for="x"> 的集合，用来核对控件是否被标注
    const labelTargets = new Set<string>();
    walk(template.root, [], (node) => {
      if (node.tag === 'label') {
        const forId = staticAttr(node, 'for');
        if (forId) labelTargets.add(forId);
      }
    });

    walk(template.root, [], (node, ancestors) => {
      if (node.type !== T_ELEMENT) return;
      const tag = node.tag ?? '';

      if (tag === 'button') {
        // 1) 每个按钮都要有点击处理（表单提交按钮除外：由 <form @submit> 接管）
        const isSubmit = staticAttr(node, 'type') === 'submit';
        if (listeners(node, 'click').length === 0 && !isSubmit) {
          add('button-has-click', line(node), '<button> 没有绑定 @click：点了不会有任何反应。');
        }

        // 2) 图标按钮必须有读屏名称
        if (!rendersText(node) && !hasAttr(node, 'aria-label') && !hasAttr(node, 'title')) {
          add(
            'icon-button-name',
            line(node),
            '没有文字的按钮必须写 aria-label（或 title），否则读屏软件读不出它是做什么的。',
          );
        }

        // 3) 用共享按钮类
        const classes = classTokens(node);
        if (!classes.some((c) => SHARED_BUTTON_CLASSES.includes(c))) {
          add(
            'button-shared-class',
            line(node),
            `按钮没有使用共享按钮类（${SHARED_BUTTON_CLASSES.join(' / ')}），外观会与其它地方不一致。`,
            classes[0],
          );
        }
      }

      // 4) 不是按钮却可点击的元素，必须能用键盘操作
      if (!NATIVELY_INTERACTIVE.has(tag)) {
        const click = listeners(node, 'click').find((p) => (p.exp?.content ?? '').trim() !== '');
        if (click) {
          const hasTabindex = hasAttr(node, 'tabindex');
          const hasRole = hasAttr(node, 'role');
          const hasKeys = listeners(node, 'keydown').length > 0;
          if (!hasTabindex || !hasRole || !hasKeys) {
            const missing = [
              !hasTabindex && 'tabindex（能否聚焦）',
              !hasRole && 'role（是什么）',
              !hasKeys && '@keydown（Enter / 空格如何触发）',
            ].filter(Boolean);
            add(
              'clickable-keyboard',
              line(node),
              `<${tag}> 能被鼠标点击，但键盘用户用不了：缺少 ${missing.join('、')}。`,
            );
          }
        }
      }

      // 5) 表单控件必须有标签
      if (FORM_CONTROLS.has(tag) && staticAttr(node, 'type') !== 'hidden') {
        const labelled =
          hasAttr(node, 'aria-label') ||
          hasAttr(node, 'aria-labelledby') ||
          (staticAttr(node, 'id') !== undefined && labelTargets.has(staticAttr(node, 'id')!)) ||
          ancestors.some((a) => a.tag === 'label');
        if (!labelled) {
          add(
            'form-label',
            line(node),
            `<${tag}> 没有关联的标签：用 <label for>、外层 <label> 或 aria-label 说明它是什么。`,
          );
        }
      }
    });

    /* ---- 模板里引用的标识符必须在 <script setup> 里真实存在 ---- */
    if (descriptor.scriptSetup || descriptor.script) {
      // 先把模板里每个节点的表达式和行号记下来：compileScript 会原地改写模板 AST
      const sites: { line: number; expressions: string[] }[] = [];
      walk(template.root, [], (node) => {
        // v-for / v-slot 这类指令的 exp 不是简单表达式，content 不是字符串，跳过
        const text = (value: unknown): string => (typeof value === 'string' ? value : '');
        const expressions = [
          ...propList(node).map((p) => text(p.exp?.content)),
          ...(node.type === T_INTERPOLATION ? [text(node.content)] : []),
        ];
        if (expressions.some((e) => e.trim() !== '')) sites.push({ line: line(node), expressions });
      });
      // Vue 模板内置的实例属性，不需要在 <script setup> 里声明
      const VUE_TEMPLATE_BUILTINS = new Set([
        '$emit', '$slots', '$attrs', '$props', '$refs', '$el', '$parent', '$root', '$nextTick', '$forceUpdate',
      ]);
      try {
        // 内联编译模板：setup 里找不到的标识符会被编译成 _ctx.xxx，组件用不了会编译成 resolveComponent(...)
        const compiled = compileScript(descriptor, {
          id: 'ui-rules',
          inlineTemplate: true,
          isProd: false,
        });
        const code = compiled.content;
        const unknown = [...new Set([...code.matchAll(/\b_ctx\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!))]
          .filter((name) => !VUE_TEMPLATE_BUILTINS.has(name));
        for (const name of unknown) {
          // 回到模板里找它第一次出现的位置，给出能直接点开的行号
          const word = new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`);
          const site = sites.find((x) => x.expressions.some((e) => word.test(e)));
          add(
            'handler-exists',
            site?.line ?? 0,
            `模板里用到的「${name}」在 <script setup> 里不存在（拼写错误或忘了声明），绑定了也不会生效。`,
            name,
          );
        }
        // 递归引用自己（按文件名推断的组件名）不算未解析
        const selfName = filename.replace(/.*\//, '').replace(/\.vue$/, '');
        const unresolved = [...code.matchAll(/resolve(?:Component|Directive)\("([^"]+)"\)/g)]
          .map((m) => m[1]!)
          .filter((n) => n !== selfName);
        if (unresolved.length > 0) {
          add(
            'unresolved-component',
            0,
            `模板里用到了没有 import 的组件 / 指令（${unresolved.join('、')}），运行时会报 Failed to resolve component。`,
          );
        }
      } catch (e) {
        add('sfc-parse-error', 0, `SFC 编译失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /* ---- 样式规则 ---- */
  for (const style of descriptor.styles) {
    violations.push(...checkCss(style.content, filename, ctx, lineOfIndex(source, style.loc.start.offset)));
  }

  /* ---- 原生对话框 ---- */
  violations.push(...checkNoNativeDialog(source, filename));
  return violations;
}

/**
 * CSS 规则。baseLine 为这段 CSS 在所属文件里的行号偏移（独立 .css 文件传 1）。
 * `isTokenSource` 为 true 的是定义令牌与全局基础规则的文件（global.css）：
 * 允许出现字面量颜色，也不受「不要绕开共享外观」三条规则的约束。
 */
export function checkCss(
  css: string,
  filename: string,
  ctx: RuleContext,
  baseLine = 1,
  isTokenSource = false,
): Violation[] {
  const violations: Violation[] = [];
  const add = (rule: RuleId, index: number, message: string, target?: string) => {
    violations.push({ rule, file: filename, line: baseLine + lineOfIndex(css, index) - 1, message, target });
  };
  const text = stripComments(css);

  /* ---- 令牌使用 ---- */
  const declaredHere = new Set([...text.matchAll(/--([a-z][\w-]*)\s*:/g)].map((m) => m[1]!));
  const defined = new Set([...ctx.definedTokens, ...declaredHere]);
  for (const m of text.matchAll(/var\(\s*--([a-z][\w-]*)/g)) {
    if (!defined.has(m[1]!)) {
      add(
        'css-undefined-token',
        m.index,
        `用了没有定义的变量 --${m[1]}（拼写错误，或忘了加到 global.css / 主题里）。`,
        m[1],
      );
    }
  }

  for (const { selector, body, index } of cssRules(text)) {
    const decls = declarations(body);

    for (const { prop, value, offset } of decls) {
      const at = index + offset;
      if (prop === 'transition' && /(^|\s)all(\s|$)/.test(value)) {
        add('css-transition-all', at, 'transition: all 会让无关属性一起产生动画，请显式列出要过渡的属性。', selector.trim());
      }
      if (prop === 'z-index' && !/^var\(\s*--z-/.test(value)) {
        add('css-z-index-token', at, `z-index 只能用 var(--z-dropdown) / var(--z-modal)，否则层级会失控（现在是 ${value}）。`, selector.trim());
      }
      if (prop === 'position' && /\bfixed\b/.test(value)) {
        add('css-fixed-position', at, '组件里不要写 position: fixed：浮层统一用 .menu / BaseModal，定位逻辑在共享代码里。', selector.trim());
      }
      if (!isTokenSource && COLOR_PROPS.has(prop) && hasLiteralColor(value)) {
        add('css-color-literal', at, `${prop} 写了字面量颜色（${value}），请改用主题变量，深浅主题才能一起变。`, selector.trim());
      }
    }

    // 下面三条是「组件不要绕开共享外观」的规则：global.css 是共享外观的定义处，不受限制
    if (isTokenSource) continue;

    // 焦点样式：不许把焦点框去掉（键盘用户会找不到焦点在哪）
    if (/:focus(-visible|-within)?\b/.test(selector) && decls.some((d) => d.prop === 'outline' && /^(none|0)\b/.test(d.value))) {
      add(
        'css-focus-outline',
        index,
        '不要在 :focus / :focus-visible 上写 outline: none。确实不该显示焦点框的容器，加 .no-focus-ring 类。',
        selector.trim(),
      );
    }

    // 共享外观只许在 controls.css 里定义
    for (const one of selector.split(',')) {
      const compound = one.trim().split(/[>+~\s]+/).filter(Boolean).pop() ?? '';
      for (const m of compound.matchAll(/\.([a-z][\w-]*)/g)) {
        if (SHARED_CLASSES.includes(m[1]!)) {
          add(
            'css-shared-redefine',
            index,
            `不要在组件里改共享类 .${m[1]} 的外观：想全局调整请改 controls.css，只想调这一处就换一个自己的类名。`,
            m[1],
          );
        }
      }
    }
  }
  return violations;
}

/** 会用到颜色的属性 — 这些属性里不允许出现字面量颜色 */
const COLOR_PROPS = new Set([
  'color', 'background', 'background-color', 'border', 'border-color', 'border-top', 'border-right',
  'border-bottom', 'border-left', 'outline', 'outline-color', 'box-shadow', 'text-shadow',
  'fill', 'stroke', 'caret-color', 'accent-color',
]);

/** 十六进制 / rgb() / hsl() 写法 */
function hasLiteralColor(value: string): boolean {
  const noUrl = value.replace(/url\([^)]*\)/g, '');
  return /#[0-9a-fA-F]{3,8}\b/.test(noUrl) || /\brgba?\(/.test(noUrl) || /\bhsla?\(/.test(noUrl);
}

/**
 * 去掉注释（保留换行，行号不变）：JS 的 // 与 /* .. *\/、Vue 模板的 <!-- -->。
 * 字符串字面量里的内容原样保留（URL 里的 // 不是注释）。
 */
export function stripAllComments(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, ' ');
  let out = '';
  let i = 0;
  while (i < source.length) {
    const lineComment = source.startsWith('//', i);
    const blockComment = source.startsWith('/*', i);
    const htmlComment = source.startsWith('<!--', i);
    if (lineComment || blockComment || htmlComment) {
      const end = lineComment ? source.indexOf('\n', i) : source.indexOf(blockComment ? '*/' : '-->', i + 2);
      const stop = end === -1 ? source.length : end + (lineComment ? 0 : blockComment ? 2 : 3);
      out += blank(source.slice(i, stop));
      i = stop;
    } else if (source[i] === '\'' || source[i] === '"' || source[i] === '`') {
      // 字符串字面量：走到未转义的结束引号（模板字符串里的 ${} 嵌套从简，不处理）
      const quote = source[i]!;
      let j = i + 1;
      while (j < source.length && source[j] !== quote) {
        j += source[j] === '\\' ? 2 : 1;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += source[i];
      i++;
    }
  }
  return out;
}

/** 禁止系统对话框：会阻塞渲染进程、样式与主题无关、也无法自动化 */
export function checkNoNativeDialog(source: string, filename: string): Violation[] {
  const violations: Violation[] = [];
  const code = stripAllComments(source);
  // 直接调用，或经 window. / globalThis. 调用；xxx.alert() 这类成员调用不算
  for (const m of code.matchAll(/(?<![\w$])(?:(?:window|globalThis)\.)?(alert|confirm|prompt)\s*\(/g)) {
    // `function confirm(` 是在声明一个同名函数，不是在调用系统对话框
    if (/function\s+$/.test(code.slice(Math.max(0, m.index - 20), m.index))) continue;
    violations.push({
      rule: 'native-dialog',
      file: filename,
      line: lineOfIndex(code, m.index),
      message: `不要用系统的 ${m[1]}()：请改用 useDialogs 的 showAlert / showConfirm / showPrompt。`,
      target: m[1],
    });
  }
  return violations;
}
