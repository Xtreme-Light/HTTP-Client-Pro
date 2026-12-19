/**
 * UI 审查例外清单 — 每一条都要写清楚「为什么可以例外」。
 * 规则本身在 src/ui-rules/ 里；目标是让这份清单尽量短，新增条目前先想想能不能改代码。
 */
export interface UiException {
  /** 豁免的规则 id；'*' 表示该文件豁免全部规则 */
  rule: string;
  /** 文件名（不含目录，如 TitleBar.vue） */
  file: string;
  /** 进一步限定到某个类名 / 选择器；留空表示该文件里整条规则都豁免 */
  target?: string;
  /** 为什么可以例外 */
  reason: string;
}

export const UI_ALLOWLIST: UiException[] = [
  {
    rule: 'button-shared-class',
    file: 'TitleBar.vue',
    target: 'workspace-toggle',
    reason: '标题栏左侧的开关带图标和文字，尺寸与 .btn / .icon-btn 都不同，样式只此一处。',
  },
  {
    rule: 'button-shared-class',
    file: 'EditorTabBar.vue',
    target: 'bar-blank',
    reason: '标签栏空白区：不可见的可聚焦区域（双击新建 / 右键菜单），没有可以套用的按钮外观。',
  },
  {
    rule: 'button-shared-class',
    file: 'SettingsPane.vue',
    target: 'settings-menu-item',
    reason: '设置页左侧的分区导航，外观是导航条目而不是按钮。',
  },
  {
    rule: 'button-shared-class',
    file: 'SettingsPane.vue',
    target: 'theme-card',
    reason: '主题预览卡片：整张卡片可点，里面是缩略图而不是按钮内容。',
  },
];

/* ---------------- 浏览器规则（src/test/browser/audit.ts）的例外 ---------------- */

/** 按选择器豁免：selector 匹配到的元素不受这条规则约束。测试会检查每一条都仍然匹配得到元素（改好了就删掉） */
export interface UiSelectorException {
  selector: string;
  /** 为什么可以例外 */
  reason: string;
}

/** 「点击目标不小于 24×24」的例外 */
export const UI_TARGET_ALLOWLIST: UiSelectorException[] = [
  {
    selector: 'input[type="checkbox"], input[type="radio"]',
    reason: '原生勾选框本身只有 14px；整行 .check-row（不小于 24px）才是点击目标',
  },
  {
    selector: '.field-label, .sort-label',
    reason: '纯文字标签：点它等于点旁边对应的输入框，输入框自己满足 24×24',
  },
];

/** 「元素不该重叠」的例外 */
export const UI_OVERLAP_ALLOWLIST: UiSelectorException[] = [];

/** 「文字被裁切要有省略号」的例外 */
export const UI_CLIP_ALLOWLIST: UiSelectorException[] = [];

/** 某条违规是否在例外清单里（file 需完全匹配；target 给了时也要匹配） */
export function isUiAllowed(rule: string, file: string, target?: string): boolean {
  return UI_ALLOWLIST.some(
    (x) =>
      (x.rule === rule || x.rule === '*') &&
      x.file === file &&
      (x.target === undefined || x.target === target),
  );
}
