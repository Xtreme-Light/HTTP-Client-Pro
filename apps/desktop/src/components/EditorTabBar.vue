<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useWorkspaceStore, isToolTab, isUntitledPath, type EditorTab } from '../stores/workspace';
import { useSettingsStore } from '../stores/settings';
import { getFs } from '../lib/backend/fs';
import BaseModal from './BaseModal.vue';
import { isContextMenuKey, useContextMenu } from '../composables/useContextMenu';
import { showAlert } from '../composables/useDialogs';
import { saveWithFeedback } from '../composables/useFileSystem';

const workspaceStore = useWorkspaceStore();
const settings = useSettingsStore();

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 保存失败统一提示（未保存询问 / 容量淘汰 / 右键菜单三处共用） */
/* ================= 布局（位置 / 单行多行） ================= */

const barClass = computed(() => [
  `pos-${settings.tabPosition}`,
  `layout-${settings.tabLayout}`,
]);

/** 左右两侧的标签栏是纵向的 */
const isVertical = computed(() => settings.tabPosition !== 'top');

/* ================= 未保存更改弹窗（单个 / 批量共用） ================= */

type DialogChoice = 'save' | 'discard' | 'cancel';

const unsavedDialog = ref<{ path: string; name: string } | null>(null);
let dialogResolve: ((choice: DialogChoice) => void) | null = null;

/** 弹出未保存询问，返回用户选择（Promise 化以支持批量关闭时串行询问） */
function askUnsaved(path: string, name: string): Promise<DialogChoice> {
  return new Promise((resolve) => {
    dialogResolve = resolve;
    unsavedDialog.value = { path, name };
  });
}

function finishDialog(choice: DialogChoice) {
  unsavedDialog.value = null;
  const resolve = dialogResolve;
  dialogResolve = null;
  if (resolve) resolve(choice);
}

async function onDialogSave() {
  if (!unsavedDialog.value) return;
  const { path } = unsavedDialog.value;
  // 没保存成功（没有文件系统、写入失败）就停在对话框上：标签页不能关，改过的内容不能丢
  if (!(await saveWithFeedback(workspaceStore, path))) return;
  finishDialog('save');
}

/**
 * 关闭单个标签页（含未保存询问）。返回是否实际关闭。
 * 工具页（设置、环境变量）/ 只读示例标签页直接关闭，无需未保存检查。
 */
async function closeTabWithConfirm(path: string): Promise<boolean> {
  const tab = workspaceStore.getTab(path);
  if (!tab) return false;
  if (isToolTab(tab) || tab.type === 'example' || !tab.isDirty) {
    workspaceStore.closeTab(path);
    return true;
  }
  const choice = await askUnsaved(path, tab.name);
  if (choice === 'cancel') return false;
  if (choice === 'save' && !workspaceStore.getTab(path)) {
    // 未命名标签保存时已原地转正（原路径已关闭）
    return true;
  }
  workspaceStore.closeTab(path);
  return true;
}

/** 批量关闭：逐个询问未保存标签，任一处取消则中止后续 */
async function closeTabsSerially(paths: string[]) {
  for (const p of paths) {
    const closed = await closeTabWithConfirm(p);
    if (!closed && workspaceStore.getTab(p)) return; // 用户取消
  }
}

function onTabClose(path: string) {
  void closeTabWithConfirm(path);
}

/* ================= 容量淘汰弹窗（全部标签未保存时由 store 触发） ================= */

const evictDialog = ref<{ path: string; name: string } | null>(null);

watch(
  () => workspaceStore.pendingEviction,
  (p) => { evictDialog.value = p ? { ...p } : null; },
);

async function onEvictSave() {
  if (!evictDialog.value) return;
  // 没保存成功就停在对话框上，不淘汰这个标签页
  if (!(await saveWithFeedback(workspaceStore, evictDialog.value.path))) return;
  evictDialog.value = null;
  workspaceStore.resolveEviction('save');
}

function onEvictDontSave() {
  evictDialog.value = null;
  workspaceStore.resolveEviction('discard');
}

function onEvictCancel() {
  evictDialog.value = null;
  workspaceStore.resolveEviction('cancel');
}

/** 标签页的悬停提示：文件显示路径，工具页和示例显示它们是什么 */
function tabTitle(tab: EditorTab): string {
  if (tab.type === 'settings') return '设置';
  if (tab.type === 'environment') return '环境变量';
  if (tab.type === 'example') return `${tab.name}（只读示例）`;
  return tab.path;
}

/* ================= 右键菜单 ================= */

/** 标签页菜单：数据是标签路径 */
const {
  isOpen: tabMenuOpen,
  data: tabMenuPath,
  menuEl: tabMenuEl,
  menuBind: tabMenuBind,
  open: openTabMenu,
  close: closeTabMenu,
} = useContextMenu<string>();

/** 标签栏空白处菜单 */
const {
  isOpen: barMenuOpen,
  menuEl: barMenuEl,
  menuBind: barMenuBind,
  open: openBarMenu,
  close: closeBarMenu,
} = useContextMenu();

/** 当前右键的标签页对象 */
const ctxTab = computed(() =>
  tabMenuPath.value ? workspaceStore.getTab(tabMenuPath.value) : undefined,
);
const ctxIsFile = computed(() => ctxTab.value?.type === 'file');
/** 「打开所在位置」仅对磁盘上真实存在的文件标签可用 */
const ctxCanReveal = computed(() =>
  !!ctxTab.value && ctxIsFile.value && !isUntitledPath(ctxTab.value.path) && !!getFs(),
);

function onTabContextMenu(e: MouseEvent, path: string) {
  e.preventDefault();
  void openTabMenu({ kind: 'point', x: e.clientX, y: e.clientY }, path);
}

function onBarContextMenu(e: MouseEvent) {
  e.preventDefault();
  void openBarMenu({ kind: 'point', x: e.clientX, y: e.clientY }, undefined);
}

function onCtxSave() {
  const path = tabMenuPath.value;
  if (!path) return;
  closeTabMenu();
  workspaceStore.switchTab(path);
  void saveWithFeedback(workspaceStore, path);
}

function onCtxSaveAs() {
  const path = tabMenuPath.value;
  if (!path) return;
  closeTabMenu();
  // 另存为统一由 App.vue 处理（原生保存对话框），指定来源标签页
  window.dispatchEvent(new CustomEvent('app:save-as', { detail: { path } }));
}

function onCtxClose() {
  const path = tabMenuPath.value;
  if (!path) return;
  closeTabMenu();
  void closeTabWithConfirm(path);
}

function onCtxCloseOthers() {
  const path = tabMenuPath.value;
  if (!path) return;
  closeTabMenu();
  const others = workspaceStore.tabs
    .filter((t) => t.path !== path && !isToolTab(t))
    .map((t) => t.path);
  void closeTabsSerially(others);
}

function onCtxCloseAll() {
  closeTabMenu();
  const all = workspaceStore.tabs.filter((t) => !isToolTab(t)).map((t) => t.path);
  void closeTabsSerially(all);
}

function onCtxReveal() {
  const path = tabMenuPath.value;
  if (!path || !ctxCanReveal.value) return;
  closeTabMenu();
  const fs = getFs();
  if (!fs) return;
  fs.revealInDir(path).catch((e) => {
    void showAlert(`无法打开「${ctxTab.value?.name ?? '文件'}」所在的位置：${messageOf(e)}`, {
      title: '打开所在位置失败',
      hint: '请确认文件仍然存在于磁盘上。',
    });
  });
}

function onCtxNewTab() {
  closeBarMenu();
  void workspaceStore.createUntitledTab();
}

/** 「标签页设置…」— 打开设置标签页并直达「标签页」配置区 */
function onCtxTabSettings() {
  closeBarMenu();
  workspaceStore.openSettings();
  // 设置页可能刚被创建，延迟一拍等 SettingsPane 挂载并注册监听后再派发
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent('app:open-tab-settings'));
  }, 0);
}

/* ================= 标签页交互 ================= */

const tabsEl = ref<HTMLElement | null>(null);

/** 最近获得键盘焦点的标签页 — Tab 键重新回到标签栏时落在这里 */
const focusedTabPath = ref<string | null>(null);

/** Tab 键的落点：最近聚焦过的标签页，其次是激活的标签页 */
function tabStopPath(): string | null {
  const focused = focusedTabPath.value;
  if (focused && workspaceStore.getTab(focused)) return focused;
  return workspaceStore.activeTabPath;
}

function onTabClick(path: string) {
  workspaceStore.switchTab(path);
}

function selectButtons(): HTMLElement[] {
  return tabsEl.value ? [...tabsEl.value.querySelectorAll<HTMLElement>('.tab-select')] : [];
}

/** 把键盘焦点移到第 index 个标签页（越界时停在首 / 尾） */
function focusTab(index: number) {
  const buttons = selectButtons();
  buttons[Math.max(0, Math.min(index, buttons.length - 1))]?.focus();
}

function onTabKeydown(e: KeyboardEvent, path: string) {
  // 键盘唤出右键菜单：菜单挂在标签页下方，焦点移进菜单
  if (isContextMenuKey(e)) {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement | null;
    if (el) void openTabMenu({ kind: 'below', el, align: 'start' }, path, { focus: true });
    return;
  }
  const index = workspaceStore.tabs.findIndex((t) => t.path === path);
  const backward = isVertical.value ? 'ArrowUp' : 'ArrowLeft';
  const forward = isVertical.value ? 'ArrowDown' : 'ArrowRight';
  switch (e.key) {
    case 'Enter':
    case ' ':
      e.preventDefault();
      workspaceStore.switchTab(path);
      return;
    case 'Delete':
      e.preventDefault();
      void closeTabFromKeyboard(path, index);
      return;
    case backward:
      e.preventDefault();
      focusTab(index - 1);
      return;
    case forward:
      e.preventDefault();
      focusTab(index + 1);
      return;
    case 'Home':
      e.preventDefault();
      focusTab(0);
      return;
    case 'End':
      e.preventDefault();
      focusTab(workspaceStore.tabs.length - 1);
      return;
    default:
  }
}

/** 键盘关掉标签页后焦点会随元素一起消失，把它挪到相邻的标签页上 */
async function closeTabFromKeyboard(path: string, index: number) {
  const closed = await closeTabWithConfirm(path);
  if (!closed) return;
  await nextTick();
  focusTab(index);
}

/* ================= 标签栏空白区 ================= */

/** 双击空白区域 → 立即新建 Untitled.http 标签页 */
function onBarDblClick() {
  void workspaceStore.createUntitledTab();
}

/**
 * 键盘（Enter / 空格 / 读屏软件）激活空白区按钮 → 新建标签页。
 * 键盘触发的 click 事件 detail 为 0；鼠标单击（detail ≥ 1）不新建，等双击。
 */
function onBarClick(e: MouseEvent) {
  if (e.detail === 0) void workspaceStore.createUntitledTab();
}

function onBarKeydown(e: KeyboardEvent) {
  if (!isContextMenuKey(e)) return;
  e.preventDefault();
  const el = e.currentTarget as HTMLElement | null;
  if (el) void openBarMenu({ kind: 'below', el, align: 'start' }, undefined, { focus: true });
}

/** 中键点击标签 → 关闭（IDE 惯例） */
function onTabAuxClick(e: MouseEvent, path: string) {
  if (e.button !== 1) return;
  e.preventDefault();
  void closeTabWithConfirm(path);
}
</script>

<template>
  <div class="editor-tab-bar" :class="barClass">
    <div
      ref="tabsEl"
      class="tabs-scroll"
      role="tablist"
      :aria-orientation="isVertical ? 'vertical' : 'horizontal'"
    >
      <div
        v-for="tab in workspaceStore.tabs"
        :key="tab.path"
        class="editor-tab"
        :class="{ active: tab.path === workspaceStore.activeTabPath }"
        @auxclick="onTabAuxClick($event, tab.path)"
        @contextmenu="onTabContextMenu($event, tab.path)"
      >
        <button
          class="tab-select"
          role="tab"
          :aria-selected="tab.path === workspaceStore.activeTabPath ? 'true' : 'false'"
          :tabindex="tabStopPath() === tab.path ? 0 : -1"
          :title="tabTitle(tab)"
          @focus="focusedTabPath = tab.path"
          @click="onTabClick(tab.path)"
          @keydown="onTabKeydown($event, tab.path)"
        >
          <span class="tab-name truncate">{{ tab.name }}</span>
          <svg v-if="tab.type === 'example'" class="tab-readonly" width="10" height="10" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <path d="M6 1a2.5 2.5 0 0 1 2.5 2.5V5h.5a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h.5V3.5A2.5 2.5 0 0 1 6 1zm1.5 4V3.5a1.5 1.5 0 1 0-3 0V5h3z"/>
          </svg>
          <span v-if="tab.isDirty" class="tab-dirty" aria-hidden="true">●</span>
          <span v-if="tab.isDirty" class="sr-only">（未保存）</span>
        </button>
        <button
          class="icon-btn tab-close"
          :title="`关闭 ${tab.name}`"
          :aria-label="`关闭 ${tab.name}`"
          @click="onTabClose(tab.path)"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <line x1="3" y1="3" x2="9" y2="9" />
            <line x1="9" y1="3" x2="3" y2="9" />
          </svg>
        </button>
      </div>
    </div>

    <!-- 空白区：双击新建标签页，右键打开标签栏菜单；键盘可聚焦（Enter 新建） -->
    <button
      class="bar-blank"
      title="双击新建 Untitled.http"
      aria-label="新建标签页"
      @dblclick="onBarDblClick"
      @contextmenu="onBarContextMenu"
      @click="onBarClick"
      @keydown="onBarKeydown"
    />

    <!-- 标签页右键菜单 -->
    <div v-if="tabMenuOpen" ref="tabMenuEl" class="menu" v-bind="tabMenuBind">
      <template v-if="ctxIsFile">
        <button class="menu-item" role="menuitem" @click="onCtxSave">保存</button>
        <button class="menu-item" role="menuitem" @click="onCtxSaveAs">另存为…</button>
        <div class="menu-sep" role="separator" />
      </template>
      <button class="menu-item" role="menuitem" @click="onCtxClose">关闭</button>
      <button class="menu-item" role="menuitem" @click="onCtxCloseAll">关闭全部</button>
      <button
        class="menu-item"
        role="menuitem"
        :disabled="workspaceStore.tabs.filter((t) => !isToolTab(t)).length <= 1"
        @click="onCtxCloseOthers"
      >
        关闭其他
      </button>
      <template v-if="ctxIsFile">
        <div class="menu-sep" role="separator" />
        <button
          class="menu-item"
          role="menuitem"
          :disabled="!ctxCanReveal"
          :title="ctxCanReveal ? undefined : '仅磁盘上已保存的文件支持'"
          @click="onCtxReveal"
        >
          打开所在位置
        </button>
      </template>
    </div>

    <!-- 标签栏空白处右键菜单 -->
    <div v-if="barMenuOpen" ref="barMenuEl" class="menu" v-bind="barMenuBind">
      <button class="menu-item" role="menuitem" @click="onCtxNewTab">新建标签页</button>
      <button class="menu-item" role="menuitem" @click="onCtxTabSettings">标签页设置…</button>
    </div>

    <!-- 未保存更改弹窗 -->
    <BaseModal
      :open="unsavedDialog !== null"
      title="未保存的更改"
      @close="finishDialog('cancel')"
    >
      <p class="modal-text">
        「{{ unsavedDialog?.name }}」有未保存的更改，关闭后将丢失。是否先保存再关闭？
      </p>
      <template #actions>
        <button class="btn" @click="finishDialog('cancel')">取消</button>
        <button class="btn btn-danger" @click="finishDialog('discard')">不保存</button>
        <button class="btn btn-primary" @click="onDialogSave">保存</button>
      </template>
    </BaseModal>

    <!-- 容量淘汰弹窗：超出最大标签数且全部未保存 -->
    <BaseModal
      :open="evictDialog !== null"
      title="标签页数量已达上限"
      @close="onEvictCancel"
    >
      <p class="modal-text">
        已达最大标签页数量（{{ settings.maxTabs }}），且所有标签页均有未保存的修改。
        是否保存「{{ evictDialog?.name }}」后将其关闭，以便打开新标签页？
      </p>
      <template #actions>
        <button class="btn" @click="onEvictCancel">取消</button>
        <button class="btn btn-danger" @click="onEvictDontSave">不保存并关闭</button>
        <button class="btn btn-primary" @click="onEvictSave">保存并关闭</button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.editor-tab-bar {
  --tab-h: calc(30px * var(--font-scale, 1));

  display: flex;
  background: var(--bg-panel);
  flex-shrink: 0;
  user-select: none;
}

/* ================= 标签栏容器：位置（头部 / 左侧 / 右侧） ================= */
.editor-tab-bar.pos-top {
  flex-direction: row;
  border-bottom: 1px solid var(--border);
  min-height: var(--tab-h);
}

.editor-tab-bar.pos-left,
.editor-tab-bar.pos-right {
  flex-direction: column;
  width: 180px;
  min-width: 180px;
  overflow: hidden;
}

.editor-tab-bar.pos-left {
  border-right: 1px solid var(--border);
}

.editor-tab-bar.pos-right {
  border-left: 1px solid var(--border);
}

/* ================= 标签滚动容器：单行 / 多行 ================= */
.tabs-scroll {
  display: flex;
  min-width: 0;
  scrollbar-width: thin;
}

.tabs-scroll::-webkit-scrollbar {
  height: 2px;
  width: 2px;
}

.tabs-scroll::-webkit-scrollbar-thumb {
  background: var(--scrollbar);
}

/* 头部 + 单行：横向滚动（layout-* 类挂在根元素上） */
.pos-top.layout-single .tabs-scroll {
  flex-direction: row;
  flex-wrap: nowrap;
  overflow-x: auto;
}

/* 头部 + 多行：自动换行，超过约 3 行后纵向滚动 */
.pos-top.layout-multi .tabs-scroll {
  flex-direction: row;
  flex-wrap: wrap;
  overflow-y: auto;
  max-height: calc(var(--tab-h) * 3 + 6px);
}

/* 左右侧：纵向排列，始终单列 */
.pos-left .tabs-scroll,
.pos-right .tabs-scroll {
  flex-direction: column;
  flex: 1;
  overflow-y: auto;
}

/* ================= 单个标签 ================= */
.editor-tab {
  display: flex;
  align-items: center;
  height: var(--tab-h);
  padding-right: 2px;
  position: relative;
  flex-shrink: 0;
  color: var(--fg-muted);
  transition:
    background-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}

.pos-top .editor-tab {
  border-right: 1px solid var(--border);
}

.pos-left .editor-tab,
.pos-right .editor-tab {
  width: 100%;
  box-sizing: border-box;
  border-bottom: 1px solid var(--border);
}

.editor-tab:hover {
  background: var(--bg-chrome);
  color: var(--fg-secondary);
}

.editor-tab.active {
  background: var(--bg-base);
  color: var(--fg-strong);
}

/* 激活指示条：随标签栏位置贴靠编辑器一侧 */
.editor-tab.active::after {
  content: '';
  position: absolute;
  background: var(--primary);
  pointer-events: none;
}

.pos-top .editor-tab.active::after {
  bottom: 0;
  left: 0;
  right: 0;
  height: 2px;
}

.pos-left .editor-tab.active::after {
  top: 0;
  bottom: 0;
  right: 0;
  width: 2px;
}

.pos-right .editor-tab.active::after {
  top: 0;
  bottom: 0;
  left: 0;
  width: 2px;
}

/* 标签主体：铺满除关闭按钮以外的整块区域 */
.tab-select {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  height: 100%;
  min-width: 0;
  padding: 0 var(--space-2);
  border: none;
  background: none;
  color: inherit;
  font-size: calc(12px * var(--font-scale, 1));
  cursor: pointer;
}

.tab-select:focus-visible,
.tab-close:focus-visible {
  outline-offset: -2px;
}

.tab-name {
  max-width: 140px;
}

.pos-left .tab-name,
.pos-right .tab-name {
  flex: 1;
  max-width: none;
}

.tab-dirty {
  color: var(--warning);
  font-size: calc(10px * var(--font-scale, 1));
  flex-shrink: 0;
}

.tab-readonly {
  color: var(--fg-muted);
  flex-shrink: 0;
}

/* 关闭按钮：位置常驻（标签宽度不跳动），只在激活、悬停、键盘聚焦到本标签时显示 */
.tab-close {
  visibility: hidden;
}

.editor-tab:hover .tab-close,
.editor-tab.active .tab-close,
.editor-tab:focus-within .tab-close {
  visibility: visible;
}

/* ================= 空白区 ================= */
.bar-blank {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 0;
  border: none;
  background: none;
  cursor: default;
}
</style>
