/**
 * 界面静态规则（不依赖 AI）。两件事：
 * 1. 每条规则都用一段「明知有问题」的源码验证它抓得住 — 规则失效会在这里先暴露；
 * 2. 对真实源码全量跑一遍，违规数必须是 0（例外走 src/test/ui-allowlist.ts，每条带原因）。
 */
import { describe, expect, it } from 'vitest';
import { checkCss, checkNoNativeDialog, checkVueFile, stripAllComments, type RuleContext, type Violation } from './engine';
import globalCss from '../styles/global.css?raw';
import themesSource from '../lib/themes.ts?raw';
import { UI_ALLOWLIST, isUiAllowed } from '../test/ui-allowlist';

/* ---------------- 收集真实源码 ---------------- */

const vueFiles = import.meta.glob('/src/**/*.vue', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const cssFiles = import.meta.glob('/src/styles/*.css', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const sourceFiles = import.meta.glob('/src/**/*.{ts,vue}', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

const isTestFile = (path: string) => /\.test\.ts$/.test(path) || path.includes('/src/test/');
const rel = (path: string) => path.replace(/^\.\./, '').replace(/^\//, '');
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** 已定义的 CSS 自定义属性：global.css 里的声明 + 主题数据里的键 */
const definedTokens = new Set<string>([
  ...[...globalCss.matchAll(/--([a-z][\w-]*)\s*:/g)].map((m) => m[1]!),
  ...[...themesSource.matchAll(/^\s*'([a-z][\w-]*)':/gm)].map((m) => m[1]!),
]);

const ctx: RuleContext = { definedTokens };

function scanAll(): Violation[] {
  const out: Violation[] = [];
  for (const [path, source] of Object.entries(vueFiles)) {
    if (isTestFile(path)) continue;
    out.push(...checkVueFile(source, rel(path), ctx));
  }
  for (const [path, source] of Object.entries(cssFiles)) {
    out.push(...checkCss(source, rel(path), ctx, 1, basename(path) === 'global.css'));
  }
  for (const [path, source] of Object.entries(sourceFiles)) {
    if (isTestFile(path)) continue;
    out.push(...checkNoNativeDialog(source, rel(path)));
  }
  return out;
}

const rules = (violations: Violation[]) => [...new Set(violations.map((v) => v.rule))];

/* ---------------- 1. 规则自检 ---------------- */

const sfc = (template: string, script = '', style = '') =>
  `<script setup lang="ts">
${script}
</script>

<template>
${template}
</template>
${style ? `<style scoped>\n${style}\n</style>` : ''}`;

const BASE_SCRIPT = `
import { ref } from 'vue';
const count = ref(0);
const name = ref('');
const tabs = ref([{ id: 1 }]);
function inc() { count.value++; }
const store = { save: () => {} };
`;

/** sfc() 生成的源码里，模板第 n 行（0-based）所在的文件行号 */
const templateLineOf = (script: string, n: number) => script.split('\n').length + 5 + n;

describe('静态规则能抓住已知问题', () => {
  it('button-has-click：按钮没有 @click', () => {
    const bad = checkVueFile(sfc('<button class="btn">保存</button>', BASE_SCRIPT), 'X.vue', ctx);
    expect(rules(bad)).toEqual(['button-has-click']);
    const good = checkVueFile(sfc('<button class="btn" @click="inc">保存</button>', BASE_SCRIPT), 'X.vue', ctx);
    expect(good).toEqual([]);
    // 表单里的提交按钮由 <form @submit> 接管，不需要自己的 @click
    const submit = checkVueFile(
      sfc('<form @submit.prevent="inc"><button class="btn" type="submit">保存</button></form>', BASE_SCRIPT),
      'X.vue',
      ctx,
    );
    expect(submit).toEqual([]);
  });

  it('handler-exists：处理函数名写错 / 用了没声明的变量', () => {
    const bad = checkVueFile(
      sfc('<button class="btn" @click="inncrement">+</button><span>{{ label }}</span>', BASE_SCRIPT),
      'X.vue',
      ctx,
    );
    const hits = bad.filter((v) => v.rule === 'handler-exists').map((v) => v.target).sort();
    expect(hits).toEqual(['inncrement', 'label']);
    // 行号指向模板里出错的那一行
    expect(bad.find((v) => v.target === 'inncrement')?.line).toBe(templateLineOf(BASE_SCRIPT, 0));
    expect(checkVueFile(sfc('<button class="btn" @click="inc">{{ name }}</button>', BASE_SCRIPT), 'X.vue', ctx)).toEqual([]);
  });

  it('unresolved-component：模板里用了没有 import 的组件', () => {
    const bad = checkVueFile(sfc('<MissingThing />', BASE_SCRIPT), 'X.vue', ctx);
    expect(rules(bad)).toContain('unresolved-component');
    // 按文件名递归引用自己不算
    expect(checkVueFile(sfc('<FileTreeNode />', BASE_SCRIPT), 'FileTreeNode.vue', ctx)).toEqual([]);
    // Vue 内置实例属性不需要声明
    expect(checkVueFile(sfc('<button class="btn" @click="inc" v-if="$slots.x">x</button>', BASE_SCRIPT), 'X.vue', ctx)).toEqual([]);
  });

  it('icon-button-name：图标按钮没有 aria-label / title', () => {
    const bad = checkVueFile(
      sfc('<button class="icon-btn" @click="inc"><svg viewBox="0 0 1 1"><path d="M0 0" /></svg></button>', BASE_SCRIPT),
      'X.vue',
      ctx,
    );
    expect(rules(bad)).toEqual(['icon-button-name']);
    const good = checkVueFile(
      sfc('<button class="icon-btn" aria-label="增加" @click="inc"><svg viewBox="0 0 1 1"><path d="M0 0" /></svg></button>', BASE_SCRIPT),
      'X.vue',
      ctx,
    );
    expect(good).toEqual([]);
  });

  it('clickable-keyboard：可点击的 div 不支持键盘', () => {
    const bad = checkVueFile(
      sfc('<div class="row" @click="inc">行</div>', BASE_SCRIPT),
      'X.vue',
      ctx,
    );
    expect(rules(bad)).toEqual(['clickable-keyboard']);
    const partial = checkVueFile(
      sfc('<div class="row" role="button" @click="inc">行</div>', BASE_SCRIPT),
      'X.vue',
      ctx,
    );
    expect(partial[0]!.message).toContain('tabindex');
    expect(partial[0]!.message).toContain('@keydown');
    expect(partial[0]!.message).not.toContain('role');
    const good = checkVueFile(
      sfc('<div class="row" role="button" tabindex="0" @click="inc" @keydown.enter.prevent="inc">行</div>', BASE_SCRIPT),
      'X.vue',
      ctx,
    );
    expect(good).toEqual([]);
    // 只用来阻止冒泡的 @click.stop 不算可点击元素
    expect(checkVueFile(sfc('<div @click.stop><button class="btn" @click="inc">x</button></div>', BASE_SCRIPT), 'X.vue', ctx)).toEqual([]);
  });

  it('button-shared-class：按钮没用共享按钮类', () => {
    const bad = checkVueFile(sfc('<button class="my-btn" @click="inc">x</button>', BASE_SCRIPT), 'X.vue', ctx);
    expect(rules(bad)).toEqual(['button-shared-class']);
    expect(bad[0]!.target).toBe('my-btn');
    // 绑定表达式里的字符串字面量也算
    expect(
      checkVueFile(
        sfc('<button :class="[\'btn\', active && \'btn-primary\']" @click="inc">x</button>', BASE_SCRIPT + '\nconst active = true;'),
        'X.vue',
        ctx,
      ),
    ).toEqual([]);
    for (const cls of ['btn', 'icon-btn', 'menu-item', 'tab', 'link-btn']) {
      const label = cls === 'icon-btn' ? 'aria-label="增加"' : '';
      expect(checkVueFile(sfc(`<button class="${cls}" ${label} @click="inc">x</button>`, BASE_SCRIPT), 'X.vue', ctx)).toEqual([]);
    }
  });

  it('form-label：输入框没有标签', () => {
    for (const tag of ['input', 'select', 'textarea']) {
      const bad = checkVueFile(sfc(`<${tag} class="input" v-model="name" />`, BASE_SCRIPT), 'X.vue', ctx);
      expect(rules(bad), tag).toEqual(['form-label']);
    }
    expect(checkVueFile(sfc('<input class="input" v-model="name" aria-label="名称" />', BASE_SCRIPT), 'X.vue', ctx)).toEqual([]);
    expect(checkVueFile(sfc('<label class="field"><input class="input" v-model="name" /></label>', BASE_SCRIPT), 'X.vue', ctx)).toEqual([]);
    expect(
      checkVueFile(
        sfc('<label class="field-label" for="n">名称</label><input id="n" class="input" v-model="name" />', BASE_SCRIPT),
        'X.vue',
        ctx,
      ),
    ).toEqual([]);
    // 隐藏控件不需要标签
    expect(checkVueFile(sfc('<input type="hidden" v-model="name" />', BASE_SCRIPT), 'X.vue', ctx)).toEqual([]);
  });

  it('css-color-literal：组件里写字面量颜色', () => {
    for (const decl of ['color: #fff;', 'background: #4ec9b0;', 'border: 1px solid rgba(0, 0, 0, 0.4);', 'box-shadow: 0 0 0 1px hsl(0, 0%, 50%);']) {
      const bad = checkCss(`.x {\n  ${decl}\n}`, 'X.vue', ctx, 1, false);
      expect(rules(bad), decl).toEqual(['css-color-literal']);
      expect(bad[0]!.line, decl).toBe(2);
    }
    expect(checkCss('.x { color: var(--fg); border: 1px solid var(--border); }', 'X.vue', ctx)).toEqual([]);
    // 令牌定义文件（global.css）本身允许写颜色
    expect(checkCss(':root { --fg: #d4d4d4; }', 'global.css', ctx, 1, true)).toEqual([]);
  });

  it('css-transition-all', () => {
    const bad = checkCss('.x { transition: all 0.15s; }', 'X.vue', ctx);
    expect(rules(bad)).toEqual(['css-transition-all']);
    expect(checkCss('.x { transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out); }', 'X.vue', ctx)).toEqual([]);
  });

  it('css-z-index-token', () => {
    const bad = checkCss('.x { z-index: 10001; }', 'X.vue', ctx);
    expect(rules(bad)).toEqual(['css-z-index-token']);
    expect(checkCss('.x { z-index: var(--z-modal); }', 'X.vue', ctx)).toEqual([]);
  });

  it('css-fixed-position', () => {
    expect(rules(checkCss('.x { position: fixed; }', 'X.vue', ctx))).toEqual(['css-fixed-position']);
    expect(checkCss('.x { position: sticky; }', 'X.vue', ctx)).toEqual([]);
  });

  it('css-focus-outline', () => {
    for (const selector of ['.x:focus', '.x:focus-visible', '.x:focus-within', '.y:hover, .x:focus-visible']) {
      const bad = checkCss(`${selector} {\n  outline: none;\n}`, 'X.vue', ctx);
      expect(rules(bad), selector).toEqual(['css-focus-outline']);
      expect(bad[0]!.target).toBe(selector);
    }
    expect(checkCss('.x:focus-visible { outline: 2px solid var(--ring); }', 'X.vue', ctx)).toEqual([]);
  });

  it('css-shared-redefine：组件里改共享类的外观', () => {
    const bad = checkCss('.btn { padding: 20px; }\n.menu .menu-item,\n.x .chip { color: var(--danger); }', 'X.vue', ctx);
    expect(bad.filter((v) => v.rule === 'css-shared-redefine').map((v) => v.target)).toEqual(['btn', 'menu-item', 'chip']);
    // 前面的类是共享类、落在别的元素上不算；名字只是前缀相同的类（.tab-close / .modal-text）也不算
    expect(checkCss('.menu .history-row { color: var(--fg); }', 'X.vue', ctx)).toEqual([]);
    expect(checkCss('.tab-close { visibility: hidden; }', 'X.vue', ctx)).toEqual([]);
  });

  it('css-undefined-token：用了没定义的变量', () => {
    definedTokens.add('fg');
    const bad = checkCss('.x { color: var(--fgg); }', 'X.vue', ctx);
    expect(rules(bad)).toEqual(['css-undefined-token']);
    expect(bad[0]!.target).toBe('fgg');
    expect(checkCss('.x { color: var(--fg); }', 'X.vue', ctx)).toEqual([]);
    // 同一段样式里自己声明的变量可以用
    expect(checkCss('.x { --tab-h: 30px; height: var(--tab-h); }', 'X.vue', ctx)).toEqual([]);
  });

  it('native-dialog', () => {
    const bad = checkNoNativeDialog("const ok = confirm('确定？');\n// 取代 alert()\nshowConfirm('x');\nwindow.alert('y');", 'X.ts');
    expect(bad.map((v) => [v.rule, v.line, v.target])).toEqual([
      ['native-dialog', 1, 'confirm'],
      ['native-dialog', 4, 'alert'],
    ]);
    // 声明同名函数不是调用系统对话框
    expect(checkNoNativeDialog('function confirm() {}\nconst prompt = 1;', 'X.ts')).toEqual([]);
    expect(checkNoNativeDialog("import { showAlert } from './useDialogs';\nvoid showAlert('x');", 'X.ts')).toEqual([]);
  });

  it('stripAllComments：注释被抹掉但行号不变，字符串里的 // 保留', () => {
    const source = "const a = 1; // alert(\n/* confirm( */ const b = 2;\nconst url = 'https://x//y'; // z\n<!-- prompt( -->";
    const stripped = stripAllComments(source);
    expect(stripped.split('\n')).toHaveLength(4);
    expect(stripped).not.toMatch(/alert\(|confirm\(|prompt\(/);
    expect(stripped).toContain("'https://x//y'");
    expect(stripped).toContain('const a = 1;');
    expect(stripped).toContain('const b = 2;');
  });

  it('sfc-parse-error：语法错误直接报出来', () => {
    const bad = checkVueFile('<template><div></template>', 'X.vue', ctx);
    expect(rules(bad)).toEqual(['sfc-parse-error']);
  });
});

/* ---------------- 2. 真实源码全量检查 ---------------- */

describe('真实源码没有界面问题（静态规则）', () => {
  const all = scanAll();
  // 例外清单之外的违规
  const unexpected = all.filter((v) => !isUiAllowed(v.rule, basename(v.file), v.target));

  it('扫描范围覆盖到应用组件、样式表与主题数据', () => {
    const components = Object.keys(vueFiles).filter((p) => !isTestFile(p));
    expect(components.map(basename).sort()).toContain('AppDialogs.vue');
    expect(components.length).toBeGreaterThan(10);
    expect(definedTokens.has('primary')).toBe(true);
    expect(definedTokens.has('bg-base')).toBe(true);
  });

  it('没有未登记的违规', () => {
    const detail = unexpected
      .map((v) => `  ${v.file}:${v.line}  [${v.rule}] ${v.message}`)
      .join('\n');
    expect(unexpected, `发现 ${unexpected.length} 处违规：\n${detail}\n`).toEqual([]);
  });

  it('例外清单里每一条都仍然对应一处真实的违规（修好了就把它删掉）', () => {
    const stale = UI_ALLOWLIST.filter(
      (x) => x.rule !== '*' && !all.some((v) => v.rule === x.rule && basename(v.file) === x.file && (x.target === undefined || v.target === x.target)),
    );
    const detail = stale.map((x) => `  ${x.file} [${x.rule}] ${x.target ?? ''}`).join('\n');
    expect(stale, `这些例外已经用不上了：\n${detail}\n`).toEqual([]);
  });
});
