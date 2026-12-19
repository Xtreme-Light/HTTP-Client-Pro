# 设计令牌与共享控件

写样式前读这一份。规则只有一条：**外观用共享类，剩下的只用令牌**。颜色、间距、圆角、阴影、层级、时长在组件里
都不写字面量（`src/ui-rules` 的静态规则会报）。定义处：`src/styles/global.css`（令牌）和 `src/styles/controls.css`（共享控件）。

## 1. 颜色角色（随主题变化）

主题里不直接配这 30 多个值的用途，而是按「角色」取名：选令牌时问的是「它是什么角色」，不是「它是什么颜色」。

| 角色 | 令牌 | 用在哪 |
| --- | --- | --- |
| 背景 · 内容区 | `--bg-base` | 编辑区、激活的页签底 |
| 背景 · 面板 | `--bg-panel` | 面板标题栏 |
| 背景 · 外壳 | `--bg-chrome` | 标题栏控件、菜单、对话框 |
| 背景 · 输入 | `--bg-input`、`--bg-input-deep` | 输入框 / 下拉框；代码块、只读内容区用更深的一档 |
| 背景 · 按钮 | `--bg-button`、`--bg-button-hover` | 默认按钮的底色与悬停 |
| 背景 · 交互反馈 | `--bg-hover`、`--bg-active` | 悬停的行 / 菜单项；按下与选中的底 |
| 文字 · 正文 | `--fg` | 一般文字 |
| 文字 · 次要 | `--fg-secondary` | 说明文字、对话框正文 |
| 文字 · 弱 | `--fg-muted` | 占位符、禁用项、弱提示。**不要用于用户必须读到的信息**（部分主题下对比度不到 4.5:1） |
| 文字 · 强 | `--fg-strong` | 标题、悬停时的文字 |
| 边框 · 分隔 | `--border` | 分隔线、菜单项之间的线 |
| 边框 · 控件 | `--border-strong` | 按钮、输入框的边 |
| 边框 · 区块 | `--border-block` | 卡片、分区块的外框 |
| 主色 | `--primary`、`--primary-hover`、`--primary-fg`、`--primary-soft` | 主操作按钮、激活指示、进度条；`-fg` 是主色底上的文字，`-soft` 是主色的浅底 |
| 链接 / 焦点环 | `--link`、`--ring` | 链接文字；键盘焦点环（同一个值，保证对比度） |
| 危险 | `--danger`、`--danger-strong`、`--danger-bg`、`--danger-border` | 删除 / 不保存这类操作、错误文字 |
| 成功 / 警告 | `--success`、`--success-hover`、`--success-fg`、`--warning` | 只表示状态，不用于按钮 |
| 遮罩 / 阴影 | `--overlay`、`--shadow` | 对话框遮罩；阴影的基色（配合 `--shadow-menu` / `--shadow-modal`） |
| 状态徽标 | `--chip-safe-*`、`--chip-write-*`、`--chip-warn-*`、`--chip-danger-*`、`--chip-neutral-*` | HTTP 方法徽标等（`-bg` 底色、`-fg` 文字） |
| 语法高亮 | `--syn-keyword`、`--syn-url`、`--syn-string`、`--syn-comment`、`--syn-number`、`--syn-bool`、`--syn-tag`、`--syn-attr` | 编辑器与代码块 |
| 查找命中 | `--search-hit`、`--search-hit-current` | 响应面板里查找的普通命中 / 当前命中 |
| 其它 | `--splitter`、`--splitter-hover`、`--scrollbar`、`--scrollbar-hover`、`--accent`、`--accent-soft` | 分割条、滚动条、编辑器里的强调底色 |

主色不是单独配的：`src/lib/themes.ts` 的 `applyThemeVars()` 按主题从 `--accent` / `--focus` 推导出 `--primary*`、`--link`、`--ring`，
所以加一套主题时不需要逐个补这几个值。`--success` 只表示状态——按钮一律用 `--primary` 或危险色，
别让「绿色按钮」和「蓝色链接」在同一屏里抢注意力。

## 2. 尺寸类令牌（与主题无关）

深浅主题共用同一套数值；浅色主题下不会另调间距。

| 类别 | 令牌 | 值 |
| --- | --- | --- |
| 间距（4px 基准） | `--space-1` … `--space-6` | 4 / 8 / 12 / 16 / 24 / 32px |
| 圆角 | `--radius-sm` / `--radius-md` / `--radius-lg` / `--radius-full` | 4px（小控件）/ 6px（按钮、菜单、输入框）/ 8px（对话框、卡片）/ 999px（徽标、进度条） |
| 阴影 | `--shadow-menu` / `--shadow-modal` | 菜单：贴身 1px + 扩散 6×16px；对话框：贴身 2px + 扩散 16×40px |
| 层级 | `--z-dropdown` / `--z-modal` | 1000（右键 / 下拉菜单）/ 1100（对话框）。`z-index` 只许用这两个 |
| 时长 | `--dur-fast` / `--dur-base` / `--ease-out` | 100ms（悬停、按下）/ 150ms（状态切换、浮层入场）/ `cubic-bezier(0.2, 0, 0, 1)` |
| 控件高度 | `--control-h-sm` / `--control-h-md` / `--control-h-lg` | 24 / 28 / 32px，随字号缩放（`--font-scale`） |
| 字体 | `--font-ui` / `--font-editor` | 界面字体 / 等宽字体（默认都是 Maple Mono 优先） |
| 字号缩放 | `--font-scale` | 1 = 13px 基准。组件里写死的字号都要乘它：`calc(12px * var(--font-scale, 1))` |

间距取值只用刻度上的数：元素内部用 `--space-1` / `--space-2`，相关元素之间 `--space-2` / `--space-3`，
分组之间 `--space-4`，分区间 `--space-5` 以上。（个别共享控件内部有 6px 的间隙，那是控件自己的细节，用共享类即可。）

**字号缩放的连带规则**：控件高度（`--control-h-*`）、带 `--font-scale` 的字号都会随设置里的字体大小变大。
一个容器如果高度写死（`36px`），里面却放着会缩放的控件，字号调到 18px 时控件就会撑出去。
这类「外壳」容器的高度也要乘上缩放：`height: calc(36px * var(--font-scale, 1))`（标题栏就是这么写的）。
纯展示的固定高度（预览缩略图、代码框）不受影响，它们内部滚动。

## 3. 共享控件

全部定义在 `src/styles/controls.css`。**不要在组件里改它们的外观**（静态规则 `css-shared-redefine`）：
想全局调整就改 `controls.css`，只想调一处就另起一个自己的类名，共享类只负责它管的那部分。

### 按钮 `.btn`

```vue
<button class="btn">取消</button>                      <!-- 默认：有边框 -->
<button class="btn btn-primary">创建</button>           <!-- 主操作：每个对话框 / 工具栏最多一个 -->
<button class="btn btn-danger">删除</button>            <!-- 破坏性操作 -->
<button class="btn btn-ghost">忽略此版本</button>       <!-- 无边框的次要操作 -->
<button class="btn btn-sm btn-ghost">清空</button>      <!-- 24px 高 -->
<button class="btn btn-lg">…</button>                   <!-- 32px 高 -->
```

高 28px，悬停 / 按下 / 禁用 / 键盘焦点都已带。主操作用 `--primary`，焦点环在主色底上自动换成 `--primary-fg`。
图标 + 文字时图标放前面（`gap: var(--space-1)`）。

### 图标按钮 `.icon-btn`

```vue
<button class="icon-btn" title="复制" aria-label="复制" @click="copy">…</button>
<button class="icon-btn bordered" title="查看请求信息" aria-label="查看请求信息">…</button>
<button class="icon-btn filled">…</button>   <!-- 主色的实心图标按钮，用于本面板最主要的动作（如「执行此请求」） -->
<button class="icon-btn danger">…</button>   <!-- 悬停变危险色，用于关闭 / 删除 -->
```

24×24，图标 16px。**必须有 `aria-label`**；`title` 只是鼠标悬停时的提示。图标本身写 `aria-hidden="true"`。
视觉上想更小可以，但可点区域不能小于 24×24——用 `::before { content: ''; position: absolute; inset: -2px }` 之类
把命中区域撑回去（编辑器的行内运行按钮就是这么做的）。

### 切换按钮（开 / 关）

「现在开着还是关着」用 `aria-pressed` 表达——它是切换，不是「当前选中项」（那个用 `aria-selected` / `aria-current`）。
共享类没有专门的开启态，照现成的写法（`TitleBar.vue` 的「工作区」开关）自己补两行：

```vue
<button
  class="icon-btn find-toggle"
  :class="{ active: matchCase }"
  title="区分大小写"
  aria-label="区分大小写"
  :aria-pressed="matchCase ? 'true' : 'false'"
  @click="matchCase = !matchCase"
>Aa</button>
```

```css
.find-toggle.active {
  background: var(--primary-soft);
  color: var(--primary);
}
```

开启态 = 主色的浅底 + 主色文字；关着的时候和普通图标按钮一模一样。
运行时审计不把 `aria-pressed` 当「点了不该有反应」的豁免——切换按钮每点一下都必须真的换状态。

### 标题栏的窗口控制按钮

最小化 / 最大化 / 关闭是**有意仿系统标题栏**的，和界面里的按钮不是一套，这是允许的例外：

- 尺寸跟标题栏一样高（`calc(36px * var(--font-scale, 1))`），不带圆角。
- 关闭按钮悬停时是实心红底 + 浅色叉（`--danger-strong` / `--fg-strong`），和 `.icon-btn.danger` 的「浅红底、红字」不同。
  `.icon-btn.danger` 是给界面里的删除、关闭标签页这类按钮用的。

自定义标题栏有两个固定的坑，改 `TitleBar.vue` 时留意：

- 窗口的最大化状态会被标题栏之外的操作改变（双击标题栏、拖到屏幕边缘贴边、Win + 方向键），
  这些不经过按钮的点击处理。所以除了点按钮时更新，还要监听窗口的 `onResized` 重新读取 `isMaximized()`，
  否则按钮会显示成相反的动作。
- `data-tauri-drag-region` 所在元素上的子元素会挡住拖拽；放在标题栏里的按钮和菜单要保持现在的结构。

### 菜单 `.menu`（配合 `useContextMenu()`）

```vue
<div v-if="isOpen" ref="menuEl" class="menu" v-bind="menuBind">
  <div class="menu-label">请求示例（只读）</div>
  <button class="menu-item" role="menuitem" @click="…">重命名</button>
  <button class="menu-item" role="menuitem" disabled>打开所在位置</button>
  <div class="menu-sep" />
  <button class="menu-item danger" role="menuitem" @click="…">删除</button>
</div>
```

固定定位、最大宽 320px、超高时在菜单内滚动，由 `useContextMenu` 负责定位、贴边钳制、Esc、点击外部关闭、
方向键和焦点归还。组件里不要写 `position: fixed`。菜单项是 `<button class="menu-item" role="menuitem">`。

### 对话框（只通过 `BaseModal`）

```vue
<BaseModal :open="show" title="修改运行配置" size="default" @close="show = false">…</BaseModal>
```

| 宽度档位 | `size` | 宽度 |
| --- | --- | --- |
| 提示、确认、单个输入 | `narrow` | 380px |
| 默认（表单） | `default` | 440px |
| 内容较宽（表格、长文本） | `wide` | 560px |

内部结构由 `BaseModal` 提供：标题（`.modal-title`，同时是对话框的无障碍名称）、可滚动的内容区、右对齐的操作栏
（`#actions` 插槽）。`close-on-backdrop` 默认 `true`；有进行中任务的对话框传 `false`，由按钮决定能否取消。
Esc、焦点移入 / 圈定 / 归还、遮罩盖住整个窗口都由它负责，不需要也不能在组件里重写。

内容区的写法：

```vue
<p class="modal-text">当前版本为 v0.6.0，是否立即更新？</p>
<p class="modal-text">第二段。</p>
```

### 徽标 `.chip`

```vue
<span class="chip chip-write">POST</span>
<span class="chip chip-lg chip-neutral">200</span>
```

语义色跟着内容走，产品里现成的两套映射在 `RequestPanel.vue`：

- 方法：`GET` / `HEAD` / `OPTIONS` → `chip-safe`；`POST` / `PUT` / `PATCH` → `chip-write`；`DELETE` / `CONNECT` / `TRACE` → `chip-danger`；其它 → `chip-neutral`
- 状态码：2xx → `chip-safe`；3xx → `chip-write`；4xx → `chip-warn`；5xx → `chip-danger`

字号 10px（`.chip-lg` 12px），圆角用 `--radius-full`。徽标只表达状态，不可点。

### 页签 `.tab`

```vue
<div class="tabs" role="tablist" aria-label="响应视图">
  <button
    :class="['tab', { active: activeTab === 'console' }]"
    role="tab"
    :aria-selected="activeTab === 'console' ? 'true' : 'false'"
    :tabindex="activeTab === 'console' ? 0 : -1"
    @click="selectTab('console')"
  >Console</button>
</div>
```

激活时底边是主色、文字用 `--fg-strong`。选中状态靠 `.active` + `aria-selected` 两者一起表达；
一组页签里只有一个停靠点（`tabindex="0"`），其余是 `-1`，方向键在页签间移动。

`.tab` 的行高是 1（为了在固定高度里垂直居中）。页签文字可能很长、要截断时，里面的 `.truncate` 要另起一个类
把文字自己的行高放开（`line-height: 1.5`），否则字体上下沿超出容器，会被切掉 2px（`EnvironmentPane.vue` 的 `.env-tab-name`）。

### 快捷键提示 `<kbd>`

```vue
<kbd>Ctrl</kbd>+<kbd>Enter</kbd>
```

直接用 `<kbd>` 元素（全局样式；等宽字体、11px、`--radius-sm` 圆角）。按键之间用 `+`，每个按键各占一个 `<kbd>`。

### 表单

```vue
<div class="field">
  <label class="field-label" for="req-name">名称</label>
  <input id="req-name" v-model="name" class="input" placeholder="（可选）">
  <select class="select">…</select>
  <textarea class="input mono"></textarea>
  <p class="field-hint">保存在请求行上方的元数据里。</p>
  <p class="field-error" role="alert">无法重命名：文件名不能为空。</p>
</div>

<label class="check-row">
  <input v-model="enabled" type="checkbox">
  <span>允许并行请求</span>
</label>
```

- 每个控件都要有 `<label for>`（静态规则 `form-label`）；实在不能显示文字标签时用 `aria-label`。
- 高 28px；紧凑场景用 `.input-sm` / `.select-sm`（24px）；代码 / URL 用 `.mono`。
- `.field-hint` 是一直显示的说明，`.field-error` 是出错时才出现的（带 `role="alert"`）。
- `.check-row` 整行可点且不小于 24px 高——原生勾选框只有 14px，别把它单独当点击目标。
- 单选组用 `role="radiogroup"` + `role="radio"` + `aria-checked`（设置页的主题卡片就是这样）。

### 其它

| 类 | 用途 |
| --- | --- |
| `.panel-header` + `.panel-title` | 面板标题栏（32px 高）：左边标题，右边放图标按钮 |
| `.section-title` | 设置页里一个分区的标题（15px） |
| `.empty-state` | 没有内容时居中的说明文字（内边距 24 / 16px）。说明「为什么空」和「怎么才有内容」 |
| `.spinner` / `.spinner-sm` | 转圈加载指示（14 / 12px），写法 `<span class="spinner" role="status" aria-label="请求执行中" />`。`prefers-reduced-motion` 下保留——它表达的是状态 |
| `.link-btn` | 样子像链接的按钮（如「回到最近一次」），必须是 `<button>` |
| `.truncate` | 单行省略号。被截断的文字要把完整内容放进 `title` |
| `.sr-only` | 只给读屏软件的文字（如图标按钮的补充说明） |
| `.no-focus-ring` | 不是操作目标、只为让快捷键路由找到焦点位置的可聚焦容器（如 `tabindex="-1"` 的 `<pre>`）。其它元素一律保留焦点环 |

## 4. 组件里写样式的约定

```css
/* 对：只用令牌，过渡显式列出属性 */
.req-row {
  display: flex;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
  transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
}
.req-row:hover,
.req-row[aria-current='true'] {
  background: var(--bg-hover);
  color: var(--fg-strong);
}

/* 错：字面量颜色 / transition: all / 字面量 z-index / position: fixed / 把焦点框去掉 */
.bad {
  color: #c586c0;
  transition: all 0.2s;
  z-index: 10000;
  position: fixed;
}
.bad:focus-visible {
  outline: none;
}
```

- 键盘焦点环是全局的（`:focus-visible`，2px，向内绘制），组件不需要也不用自己写；鼠标点击不显示。
- 文本类控件（输入框、下拉框）用鼠标聚焦时也有边框高亮，否则看不出焦点在哪个输入框里。
- 固定定位的浮层不会被祖先的 `overflow: hidden` 裁掉，普通元素会——可点的东西不要放进 `overflow: hidden`
  的容器边缘（浏览器规则的 `clipped` 会报）。
- 文字可能超长的地方加 `.truncate` 并给 `title`；多行文字用 `line-clamp` 或让它换行。内容被裁切却没有省略号会被报。
- 系统开启「减少动态效果」时，`global.css` 末尾的媒体查询会统一去掉过渡和动画，组件不用自己处理。

钉在滚动区底边的操作条（内容多时只有上面的列表滚动）：

```css
.scroll-area {
  overflow-y: auto;
  container-type: size;
}

.action-bar {
  position: sticky;
  bottom: 0;
  padding: var(--space-2) 0 var(--space-4);
  border-top: 1px solid var(--border);
  background: var(--bg-base);
}

/* 滚动区矮到放不下「说明 + 标题 + 一行 + 这条」时不再钉住，否则它会把上面全盖住 */
@container (max-height: 15em) {
  .action-bar {
    position: static;
  }
}
```

底部的留白写在条自己身上（它要贴着滚动区底边），滚动区本身底部不留。条必须给滚动区至少留出三行高的可见地方，
盖得更多的会被浏览器规则按重叠报出来。
