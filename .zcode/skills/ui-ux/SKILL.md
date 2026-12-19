---
name: ui-ux
description: >
  HTTP Client Pro 桌面端（apps/desktop，Vue 3 + Tauri）的界面规范与审查流程：设计令牌、共享控件、改界面的步骤、
  不靠 AI 的机器审查（pnpm ui:check）。只要任务碰到 apps/desktop 下的 .vue / .css、新增或修改按钮 / 菜单 / 对话框 / 面板、
  调整间距颜色圆角、界面文案、键盘与焦点、深浅主题，或者排查「按钮点了没反应」「界面重叠」「console 报错」，都用它——
  哪怕用户没有说「UI」两个字。
when_to_use: >
  新增或修改 apps/desktop 的界面组件；写界面相关的 Vue 模板或 CSS；设计对话框、右键菜单、工具栏、空状态、错误提示；
  审查一段界面改动；给界面补审计测试（*.audit.test.ts、*.browser.test.ts）；用户说界面不好看、不统一、点不动、键盘用不了。
license: MIT OR Apache-2.0
---

# UI/UX：HTTP Client Pro 桌面端

这个技能解决两件事：**界面怎么写才统一**，以及**怎么在不靠人盯的情况下发现界面问题**。
前者靠令牌和共享控件（写法只有一种），后者靠四层机器规则（`pnpm --filter desktop ui:check`）。

## 1. 先了解这个产品

HTTP Client Pro 是一个桌面 HTTP 客户端：中间是 `.http` 文件编辑器，一侧是工作区文件树和标签页，
另一侧是请求集合与响应面板。用户一开就是几个小时，靠键盘和视觉扫描工作。

- 代码在 `apps/desktop`：Vue 3.5 + TypeScript + Pinia + CodeMirror 6，外壳是 Tauri 2。
- 令牌在 `src/styles/global.css`，共享控件在 `src/styles/controls.css`。
- 界面语言是中文。只有 `Console` / `Request` 两个页签名和技术标识符（方法名、头字段、状态码）保持原样。
- **全界面用等宽字体（默认 Maple Mono）是有意为之**。通用前端审美会把等宽字体当反模式，这里不是：请求行、URL、
  JSON 都要对齐着看。不要「修正」它。
- 密度偏紧凑：控件高度 24 / 28 / 32px，最小窗口 800×600。任何新界面都要在这个尺寸下放得下。
- 8 套主题（深浅都有），颜色一律来自主题变量；深色和浅色都要看得过去。
- 实际运行在 WebView2（Windows）和 WebKitGTK（Linux），机器规则在 Chromium 里验证。结构性问题机器能查，
  引擎之间的像素差异要靠 `pnpm tauri:dev` 里的人眼。

## 2. 设计原则（拿不准的时候回到这里）

1. **安静分层。** 靠背景明度区分层级（编辑区 → 面板 → 标题栏 → 浮层），不靠边框和阴影堆叠。
   一个界面上「有边框的东西」越少，用户越容易找到该看的地方。
2. **密集但可读。** 间距用刻度（4 / 8 / 12 / 16 / 24 / 32），不在刻度之间的值上做微调；
   行内元素用小一号的字和弱一档的前景色做次要信息。
3. **一个界面只有一个主操作。** `.btn-primary` 每个对话框、每个工具栏最多出现一次。强调色是稀缺资源，
   到处都是就等于没有。
4. **每种状态都要设计。** 默认、悬停、按下、键盘焦点、禁用、进行中、空数据、出错——写一个控件时把这八种
   状态逐一过一遍。漏掉的那一种，就是用户实际会遇到的那一种。
5. **动效只用来解释因果。** 悬停、焦点、状态切换可以过渡（100–150ms）；入场动画只在浮层出现时用（150ms，上移 4px）。
   为了「有生命感」而加的装饰性动画一律不要——这是工具，不是落地页。
6. **键盘是一等公民。** 能用鼠标完成的事，必须能用键盘完成，并且焦点去哪了看得见。
7. **报错要说下一步。** 错误信息 = 发生了什么 + 该怎么办（「可以点『打开下载页』手动下载安装包，或稍后再试」）。
   只写「操作失败」等于没写。
8. **不装饰。** 没有渐变、没有发光、没有纯装饰的图标和分隔线。问自己：去掉它用户会损失信息吗？不会就去掉。

## 3. 动手前读这两份参考

- **要写样式或模板**：先读 `references/design-tokens.md`（令牌表、共享类、每种控件的正确写法）。
  优先找现成的共享类；共享类不够用时才写 scoped 样式，并且只用令牌。
- **自查或审查别人的改动**：读 `references/checklist.md`（按领域分组的检查项，标明了哪些机器会查、哪些要人看）。

再打开一个已经收敛过的邻居组件当参照，例如 `src/components/RequestPanel.vue`（行 + 图标按钮 + 两个对话框）、
`src/components/EditorTabBar.vue`（标签页 + 右键菜单）、`src/components/SettingsPane.vue`（表单分区）。
新代码的写法应该和它们放在一起看不出区别。

## 4. 改界面的流程

1. **定位。** 用 `mcp__semble__search` 找到要改的组件和它已有的测试（`X.test.ts`、`X.audit.test.ts`）。
   看一眼 `src/test/browser/scenarios.ts` 里有没有覆盖这个界面的场景。没有也不一定是缺口：
   只有新增对话框、菜单或整页布局才需要补浏览器场景（见第 4 步）；在已有界面里加一个按钮不需要。
2. **改。** 模板用共享类；样式只用令牌；文案中文；行为按下面第 6 节的写法。
   删掉的界面要连它的测试、场景、例外清单条目一起删。
3. **跑机器规则。**

   ```bash
   pnpm --filter desktop ui:check   # 静态规则 + 运行时审计 + 真实浏览器里的布局、焦点与整页点击（约 50 秒，需要本机 Chrome）
   pnpm --filter desktop build      # 含 vue-tsc 类型检查
   ```

   有失败就修界面，不要改规则、不要加例外来让它变绿（例外怎么加见第 5 节末尾）。
4. **给新界面补上规则覆盖。** 机器规则只检查「被带到过的状态」。新增了按钮、弹层或布局，就要补：
   - 组件里新增了按钮或状态 → 在它的 `X.audit.test.ts` 里加一个状态，让审计器逐个点一遍。
   - 新增了对话框、菜单，或一种新的整页布局（新分区、新工具栏）→ 在 `src/test/browser/scenarios.ts` 加场景。
     弹层要写 `trigger`（触发元素的选择器），测试会顺便验证「关掉后焦点回到它」。
   - 新增了右键菜单项，或者某个按钮要用文件系统、桌面壳这类**不一定存在**的能力 → 在
     `src/App.plain.browser.test.ts` 的 `states` 里加状态，并把按钮文字加进「审计确实走到了…」那条断言。
5. **人工看一眼。** `pnpm tauri:dev` 里过一遍：深色和浅色、窗口缩到 800×600、设置里的三种标签栏位置（上 / 左 / 右）、
   新浮层贴着窗口边缘弹出、只用键盘走一遍新流程。这一步机器替不了。

## 5. 机器会检查什么

四层，各管一段。知道每层管什么，才能判断一个问题为什么没被查出来（通常是那个状态没被带到）。

| 层 | 在哪 | 查什么 |
| --- | --- | --- |
| 静态规则 | `src/ui-rules/`（`pnpm test` 里就有） | 读源码：`<button>` 没绑 `@click`、处理函数名写错、模板里用了没导入的组件、图标按钮没有可读名称、可点击的非按钮元素不能键盘操作、按钮没用共享类、表单控件没有标签、字面量颜色、`transition: all`、字面量 `z-index`、组件里写 `position: fixed`、把焦点框去掉、在组件里改共享类、用了未定义的令牌、调用系统 `alert/confirm/prompt` |
| 运行时审计 | `src/**/*.audit.test.ts`（`pnpm test` 里就有） | 把组件挂到 happy-dom，对每个可用的按钮点一下，断言**至少一样东西变了**（DOM、store、发出的事件、mock 调用、焦点）；打开的新弹层里的按钮递归审计；全程 console 没有报错和警告。依赖（文件系统、后端）是替身，永远可用、永远成功 |
| 真实环境点击审计 | `src/App.plain.browser.test.ts`（`pnpm test:ui`，系统 Chrome） | 像 `pnpm dev` 一样运行整个 App，**不替换文件系统和更新检查**，对整页的按钮和右键菜单里的每一项真点一遍。专抓「按钮依赖的能力在当前环境里不存在」（浏览器调试模式下的文件系统、系统选择框）。自带审计器自检和「确实审计到了按钮」的断言 |
| 浏览器规则 | `src/App.browser.test.ts`（`pnpm test:ui`，系统 Chrome） | 真实布局：元素重叠、可点元素被裁切、浮层没完整落在视口里、文字被裁却没有省略号、整页横向滚动、点击目标小于 24×24、可点元素的中心点被挡住、遮罩没盖住整个窗口、真实引擎里的 console 报错；键盘：Esc 关闭并把焦点还给触发元素、Tab 走得到该走的地方 |

覆盖面：深色 / 浅色 × 1200×800 / 800×600 × 标签栏在上 / 左 / 右 × 空白 / 打开文件 / 执行过请求；
17 个对话框状态；4 种右键菜单贴着窗口四角弹出；设置页 5 个分区；环境变量页 8 种状态；以上大部分在字号调到最大（18px）
时再跑一遍（写死高度的容器这时最容易装不下随字号变大的控件）。
真实环境点击审计覆盖 7 种状态：首次启动、打开了一个请求示例、5 种右键菜单（示例标签页、未命名标签页、标签栏空白处、
目录树空白处、编辑器）；设置页和环境变量页在前两个状态里被整页点到。

**例外**集中在 `src/test/ui-allowlist.ts`（按文件 + 规则，或按选择器），每条必须写原因；个别元素也可以用
`data-ui-allow-overlap` / `data-ui-allow-clip` / `data-ui-small-target` 属性就地声明。
运行时审计不走这份清单——它的豁免是审计用例自己的参数（`inert` / `expectedOutput` / `dismiss`），写在各自的审计文件里，
用法见 `references/checklist.md` 的 K 节。
浏览器套件最后有一条自检：**从没挡住过任何问题的例外会让测试失败**，所以问题修好后要同时删掉例外。
加例外之前先问：能不能改代码？清单的目标是趋近于空。

**遇到机器没查到的问题**：先修掉，再把这一类问题变成规则，否则下次还会回来。静态的加到 `src/ui-rules/engine.ts`，
并在 `rules.test.ts` 里用一段明知有问题的源码验证它抓得住；运行时的改 `src/test/audit.ts`；布局的在
`src/test/browser/audit.ts` 里加一种问题类型。每条规则都要有这样的自检——没有自检的规则等于没有。
还有一种失效更隐蔽：规则自己坏了，测试不红，只是永远绿（真实出过：一个状态一个按钮都没审计到却通过）。
所以写审计状态时必须同时断言「它真的审计到了按钮」，改审计器要先过它自己的自检（`src/test/audit.test.ts`、
`App.plain.browser.test.ts` 开头那条）。给规则加容忍（例外的另一种形式）也一样：容忍的每条边界都要有一条自检走到
（例子：`App.browser.test.ts` 的「规则自检：钉住的条」）。

**机器查不到的**：颜色对比度是否达标、间距节奏是否舒服、文案是否说人话、WebView2 / WebKitGTK 里的像素差异、
真实窗口的行为（最大化、拖拽区——测试里窗口是替身）。这些留给第 4 节第 5 步的人眼。

## 6. 常见界面的写法

完整示例在 `references/design-tokens.md`，这里是最容易出错的几条约定。

**按钮**

```vue
<button class="btn btn-primary" :disabled="!name.trim()" @click="create">创建</button>
<button class="icon-btn" title="复制" aria-label="复制" @click="copy">…</button>
```

图标按钮必须有 `aria-label`（`title` 只当提示）。做了会改变数据的事的按钮，用 `:disabled` 表达「现在不能做」，
不要让它可点但没反应——审计会把「点了什么都没变」当成问题。

**要用文件系统的操作**（保存、另存为、引入文件夹、新建、重命名、删除…）从 `requireFs(功能名)` 取，保存走 `saveWithFeedback()`。
两者在没有桌面壳或操作失败时会自己弹提示：

```ts
import { requireFs, saveWithFeedback } from '../composables/useFileSystem';

const fs = requireFs('引入文件夹');
if (!fs) return; // 提示已经弹过了

// 没保存成功就停在这里，不要接着关标签页
if (!(await saveWithFeedback(workspaceStore, path))) return;
```

不要写 `if (!fs) return;`（在浏览器里调试时就是一个点了没反应的按钮），也不要直接调 `store.saveTab()` 后不看返回值。
`catch` 里只 `console.error` 而不弹提示，等于没处理：用户什么也看不到。

**右键菜单 / 下拉菜单**：用 `useContextMenu()`，不要自己算坐标。

```ts
const { isOpen, menuEl, menuBind, open, close } = useContextMenu<{ id: string }>();

// 鼠标：菜单落在鼠标位置
function onContextMenu(e: MouseEvent, id: string) {
  e.preventDefault();
  void open({ kind: 'point', x: e.clientX, y: e.clientY }, { id });
}
// 键盘（菜单键 / Shift+F10）：挂在那一行下方，并把焦点移进菜单
if (isContextMenuKey(e) && rowEl.value) void open({ kind: 'below', el: rowEl.value, align: 'start' }, { id }, { focus: true });
```

```vue
<div v-if="isOpen" ref="menuEl" class="menu" v-bind="menuBind">
  <button class="menu-item" role="menuitem" @click="rename">重命名</button>
  <div class="menu-sep" />
  <button class="menu-item danger" role="menuitem" @click="remove">删除</button>
</div>
```

菜单的定位、窗口边界钳制、Esc、点击外部关闭、方向键、焦点归还都由它负责。
**菜单项要打开对话框时，先 `close()` 再打开**——否则菜单会留在对话框后面，对话框关掉后焦点也回不到那一行。

**对话框**：组件内的用 `<BaseModal>`，全局的用 `useDialogs`。不要用系统的 `alert` / `confirm` / `prompt`
（会阻塞渲染进程、样式和主题无关、也没法自动化测试）。

```vue
<BaseModal :open="show" title="新建文件" size="narrow" @close="show = false">
  <div class="field">
    <label class="field-label" for="new-file-name">文件名</label>
    <input id="new-file-name" v-model="name" class="input" @keyup.enter="create">
    <p class="field-hint">保存在当前目录。</p>
  </div>
  <template #actions>
    <button class="btn" @click="show = false">取消</button>
    <button class="btn btn-primary" :disabled="!name.trim()" @click="create">创建</button>
  </template>
</BaseModal>
```

```ts
const ok = await showConfirm('将删除该文件，删除后无法恢复。', { title: '确认删除文件', confirmText: '删除', danger: true });
if (!ok) return;
void showAlert(`无法保存「${name}」：${reason}`, { title: '保存失败', hint: '请检查文件是否被其它程序占用。' });
const path = await showPrompt('输入文件的完整路径：', { title: '另存为', defaultValue: '/ws/Untitled.http' });
```

`BaseModal` 负责 Esc、点击遮罩、焦点移入 / 圈定 / 归还，对话框开着时焦点不会掉出去。操作栏的顺序是「取消」在左、
主操作在右；破坏性操作用 `.btn-danger` 或 `danger: true`（默认焦点落在「取消」上，回车不会误删）。
每个对话框里只「关掉它」的按钮只允许是「取消」、查看类的「关闭」「确定」。

**工具页（设置、环境变量）**：从顶栏按钮打开成一个特殊标签页，不挡住别的标签页。store 里加一种 `type`，
用 `openXxx()` 打开（已开着就切回去），`App.vue` 里按 `isXxxActive` 用 `v-if` 切换面板：

```ts
workspaceStore.openEnvironment();          // TitleBar 的按钮 → App.vue
// App.vue
<SettingsPane v-if="workspaceStore.isSettingsActive" />
<EnvironmentPane v-else-if="workspaceStore.isEnvironmentActive" />
<EditorPane v-else />
```

工具页不占标签页容量，「关闭全部 / 关闭其它」也不会关掉它（`isToolTab`），会随会话恢复。

**钉住的条（吸顶的表头、吸底的操作栏）**：`position: sticky` 的条盖住从它下面滚过去的内容是它的本职，规则不报；
但它必须给滚动区至少留出三行高的可见地方，盖得更多的按重叠报。滚动区可能很矮时（最小的窗口 + 最大的字号），
用容器查询在太矮的时候取消钉住，让它回到列表后面的正常位置：

```css
.scroll-area {
  overflow-y: auto;
  container-type: size;      /* 让下面的 @container 能问「现在有多高」 */
}
.bar {
  position: sticky;
  bottom: 0;
  background: var(--bg-base);  /* 要盖得住从下面滚过去的内容 */
}
@container (max-height: 15em) {
  .bar { position: static; }
}
```

**选中与切换**：表示「当前选中项」（标签页、页签、树节点、请求行）用 `aria-selected` / `aria-current` / `aria-checked`；
表示「开 / 关」的切换按钮才用 `aria-pressed`。审计靠这几个属性区分「点当前项本来就不该有反应」和
「切换按钮每点一下都必须换状态」——用错属性，两种都会被报出来。切换按钮的开启态写法见 `references/design-tokens.md`。

## 7. 反模式（都在这个项目里真实出现过）

- 模板里写了 `@click="handlesave"`（拼写错）→ 静态规则 `handler-exists`。
- 自写右键菜单，用估算的尺寸做边界钳制 → 贴边时伸出窗口。用 `useContextMenu`。
- 组件里 `position: fixed` 手搓浮层 → 层级失控、被祖先的 `overflow: hidden` 裁掉。用 `.menu` / `BaseModal`。
- 查找栏的「上一个 / 下一个」在没有匹配时也能点，点了没反应 → 加 `:disabled`。
- 复制失败（剪贴板权限被拒）时什么都不说 → `showAlert` 告诉用户可以手动选中复制。
- 行内运行按钮看起来 20×20、实际可点区域也是 20×20 → 用 `::before` 把命中区域撑到 24×24。
- 勾选行只有 18px 高 → `.check-row { min-height: var(--control-h-sm) }`。
- 用 `v-if` 移除的对话框不归还焦点（`open` 永远是 `true`）→ `useModal` 在卸载前归还。永远走 `BaseModal`。
- 被聚焦的按钮变成禁用后焦点掉到 `<body>` → `useModal` 会拉回对话框；失败后把焦点放到推荐的下一步上。
- 为了「统一」给每个面板都加边框和标题栏 → 界面变吵。用背景明度分层。
- 英文文案混在中文界面里（Copy、Clear、Import directory）。只保留 `Console` / `Request` 和技术标识符。
- 给深色主题单独写一份数值（间距、阴影）→ 浅色主题下对不上。尺寸类令牌与主题无关。
- 自定义解析器 / 钩子里抛异常没被发现 → 浏览器规则的 `console` 会抓（曾让整份文档的高亮出不来）。
- 容器高度写死、里面的控件却随字号缩放 → 字号调大后控件撑出去。容器高度也要乘 `--font-scale`（见 `references/design-tokens.md`）。
- 自定义标题栏只在自己点按钮时读取最大化状态 → 双击标题栏 / 贴边之后按钮显示反了。要监听窗口的 `onResized`。
- 没有桌面壳时 `if (!fs) return;` → 在浏览器里调试时「引入文件夹」「另存为…」「打开文件」点了没反应，用户手点才发现。走 `requireFs()`。
- 对话框里的「保存」不问 `saveTab()` 的结果就关标签页 → 没保存成功也关了，修改丢失。走 `saveWithFeedback()`。
- 引入文件夹失败时只 `console.error` → 用户什么也看不到。`showAlert`，写上下一步。
- 先弹确认框、等用户回答之后才收起右键菜单 → 确认框关掉后焦点掉到 `<body>`。先收起菜单再弹。
- 下载失败后焦点还留在刚被禁用的按钮上 → 掉到 `<body>`。`nextTick` 后把焦点放到推荐的下一步（「打开下载页」）。
- 「请求示例」菜单里已经打开的那一项没标 `aria-current` → 再点一次看起来没反应，审计按「点了没效果」报出来。
- 审计只跑在「依赖永远可用、永远成功」的替身上 → 「没有桌面壳时点了没反应」查不出来。依赖不一定存在的能力，在真实环境点击审计里加状态。
- 一个按钮都没审计到的状态照样通过（右键点在注释行上，编辑器的菜单根本没弹）→ 整套检查是绿的，其实什么都没查。
  每个审计状态都断言它真的审计到了按钮。
- 把带省略号的文字放进共享页签 `.tab`（行高是 1）→ 字的上下沿超出容器，被切掉 2px（「staging」的 g）。给文字自己放开行高。
- 矮滚动区里钉住的添加条盖住了上面的说明和标题（800×600 + 最大字号 + 环境很多）→ 用 `@container` 在太矮时取消钉住。
  这个问题机器规则报了重叠，截图也看得出来；只跑规则不看图会漏掉「要滚动才看得到添加行」这半个问题。
- 删掉一行之后，对话框把焦点还给已经不存在的「删除」按钮 → 焦点掉到 `<body>`。更新完把焦点接到添加框上。

## 8. 来源

下面的清单与检查项是我用自己的话重新组织的，出处如下；原文的许可以各上游仓库为准。

- **Vercel Web Interface Guidelines**（vercel-labs/web-interface-guidelines）：交互反馈、状态覆盖、表单、动效克制、
  布局稳定性这些思路来自它，这里只保留了适用于桌面工具的部分。
- **WAI-ARIA Authoring Practices**（W3C）：标签页、树、菜单、对话框的键盘交互和焦点管理。
- **WCAG 2.2**：2.5.8 目标尺寸（最小 24×24）、1.4.3 文字对比度（至少 4.5:1）、2.1.2 键盘焦点不得被困住。
- **本项目的审计结果**：`src/**/*.audit.test.ts`、`src/App.browser.test.ts` 和 `src/App.plain.browser.test.ts` 抓到过的真实缺陷，第 7 节逐条对应。

没有采用的：通用「落地页审美」类指南（大标题、装饰渐变、把等宽界面当缺陷）。它们面向营销页，和这个产品冲突。
