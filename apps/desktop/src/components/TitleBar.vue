<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { getCurrentWindow, type Window } from '@tauri-apps/api/window';
import { EXAMPLES } from '../lib/examples';
import { isTauri } from '../lib/updates';
import { useContextMenu } from '../composables/useContextMenu';

// ---- emit & props 声明（必须在使用前定义）----
const emit = defineEmits<{
  (e: 'toggle-sidebar'): void;
  (e: 'open-settings'): void;
  (e: 'open-environment'): void;
  (e: 'check-updates'): void;
  (e: 'open-example', id: string): void;
}>();

const props = defineProps<{
  sidebarVisible?: boolean;
  /** 已经在标签页里打开的示例 id：菜单里对应的条目标成「当前项」 */
  openExamples?: string[];
  /** 当前环境的名字，只用在「环境变量」按钮的悬停提示里 */
  currentEnvironment?: string | null;
}>();

/**
 * 窗口控制只在 Tauri 桌面端有意义。纯浏览器模式（pnpm dev）里没有 __TAURI_INTERNALS__，
 * getCurrentWindow() 会在 setup 期间直接抛错、让整个应用白屏，所以先判断再取。
 */
const appWindow: Window | null = isTauri() ? getCurrentWindow() : null;
const isMaximized = ref(false);

// ---- 请求示例下拉菜单 ----
const {
  isOpen: exampleMenuOpen,
  menuEl: exampleMenuEl,
  menuBind: exampleMenuBind,
  open: openExampleMenu,
  close: closeExampleMenu,
} = useContextMenu();
const exampleButtonEl = ref<HTMLElement | null>(null);

/**
 * 键盘激活（Enter / 空格）打开时焦点移进菜单，方向键才能接着用；
 * 鼠标点开的焦点留在按钮上。键盘触发的 click 事件 detail 为 0。
 */
function toggleExampleMenu(e: MouseEvent) {
  if (exampleMenuOpen.value) {
    closeExampleMenu();
    return;
  }
  const el = exampleButtonEl.value;
  if (el) void openExampleMenu({ kind: 'below', el, align: 'end' }, undefined, { focus: e.detail === 0 });
}

function openExample(id: string) {
  closeExampleMenu();
  emit('open-example', id);
}

// ---- 窗口控制 ----
async function minimize() {
  await appWindow?.minimize();
}

/** 按钮的图标和提示要跟着「现在是不是最大化」走 */
let queryingMaximized = false;
let maximizedQueryPending = false;
async function syncMaximized() {
  if (!appWindow) return;
  // 拖动窗口边缘时 resize 事件连着来：一次只问一个；期间又来的合并成「问完再补一次」，最后的状态不会丢
  if (queryingMaximized) {
    maximizedQueryPending = true;
    return;
  }
  queryingMaximized = true;
  try {
    isMaximized.value = await appWindow.isMaximized();
  } catch {
    // 窗口已经在关闭：问不到就保持现状
  } finally {
    queryingMaximized = false;
    if (maximizedQueryPending) {
      maximizedQueryPending = false;
      void syncMaximized();
    }
  }
}

async function toggleMaximize() {
  if (!appWindow) return;
  await appWindow.toggleMaximize();
  await syncMaximized();
}
async function close() {
  await appWindow?.close();
}

let unlistenResize: (() => void) | null = null;
let disposed = false;

onMounted(() => {
  void syncMaximized();
  // 双击标题栏、拖到屏幕边缘贴边、Win + 方向键都会改变最大化状态，但不经过这里的按钮。
  // 窗口尺寸一变就重新问一次，否则按钮会显示成相反的动作。
  void appWindow?.onResized(() => { void syncMaximized(); }).then((unlisten) => {
    // 登记完成之前组件就已经被卸载：立刻撤掉，别把监听留在窗口上
    if (disposed) unlisten();
    else unlistenResize = unlisten;
  });
});

onUnmounted(() => {
  disposed = true;
  unlistenResize?.();
  unlistenResize = null;
});
</script>

<template>
  <div class="titlebar" data-tauri-drag-region>
    <!-- 左侧：工作区开关 -->
    <div class="menu-bar">
      <button
        class="workspace-toggle"
        :class="{ active: props.sidebarVisible }"
        :title="props.sidebarVisible ? '隐藏工作区' : '显示工作区'"
        :aria-pressed="props.sidebarVisible ? 'true' : 'false'"
        @click="emit('toggle-sidebar')"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M2 2h5v12H2zm7 0h5v12H9z" opacity=".3"/>
          <path d="M2 2h5v12H2V2zm1 1v10h3V3H3zm6-1h5v12H9V2zm1 1v10h3V3h-3z"/>
        </svg>
        <span>工作区</span>
      </button>
    </div>

    <!-- 右侧：检查更新 + 请求示例 + 环境变量 + 设置 + 窗口控制 -->
    <div class="titlebar-right">
      <button
        class="titlebar-btn icon-btn"
        title="检查更新"
        aria-label="检查更新"
        @click="emit('check-updates')"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
          <path d="M13.5 1.5v3h-3" />
          <path d="M8 5.8v3l1.8 1.2" />
        </svg>
      </button>

      <!-- 请求示例：下拉菜单，点击条目以只读标签页打开 -->
      <button
        ref="exampleButtonEl"
        class="titlebar-btn icon-btn"
        title="请求示例"
        aria-label="请求示例"
        :class="{ active: exampleMenuOpen }"
        @click="toggleExampleMenu"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 2.5h7L13 5.5v8a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5v-11a.5.5 0 0 1 .5-.5z" />
          <path d="M10 2.5V6h3" />
          <path d="M5.5 9h5M5.5 11.5h3.5" />
        </svg>
      </button>
      <div v-if="exampleMenuOpen" ref="exampleMenuEl" class="menu" v-bind="exampleMenuBind">
        <div class="menu-label">请求示例（只读）</div>
        <button
          v-for="ex in EXAMPLES"
          :key="ex.id"
          class="menu-item"
          role="menuitem"
          :aria-current="props.openExamples?.includes(ex.id) ? 'true' : undefined"
          @click="openExample(ex.id)"
        >
          {{ ex.title }}
        </button>
      </div>

      <!-- 环境变量：和设置一样打开成一个标签页 -->
      <button
        class="titlebar-btn icon-btn"
        :title="props.currentEnvironment ? `环境变量（当前：${props.currentEnvironment}）` : '环境变量'"
        aria-label="环境变量"
        @click="emit('open-environment')"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6 2.5c-1.4 0-2 .7-2 2v1.3c0 .9-.4 1.6-1.3 2.2.9.6 1.3 1.3 1.3 2.2v1.3c0 1.3.6 2 2 2" />
          <path d="M10 2.5c1.4 0 2 .7 2 2v1.3c0 .9.4 1.6 1.3 2.2-.9.6-1.3 1.3-1.3 2.2v1.3c0 1.3-.6 2-2 2" />
        </svg>
      </button>

      <!-- 设置：直接打开设置标签页 -->
      <button
        class="titlebar-btn icon-btn"
        title="设置"
        aria-label="设置"
        @click="emit('open-settings')"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M8 1.5a1.5 1.5 0 0 1 1.5 1.5v.5l.4.2.4-.4a1.5 1.5 0 1 1 2.1 2.1l-.4.4.2.4h.5a1.5 1.5 0 0 1 0 3h-.5l-.2.4.4.4a1.5 1.5 0 1 1-2.1 2.1l-.4-.4-.4.2v.5a1.5 1.5 0 0 1-3 0v-.5l-.4-.2-.4.4a1.5 1.5 0 1 1-2.1-2.1l.4-.4-.2-.4H4a1.5 1.5 0 0 1 0-3h.5l.2-.4-.4-.4a1.5 1.5 0 1 1 2.1-2.1l.4.4.4-.2V3A1.5 1.5 0 0 1 8 1.5zm0 4.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>
        </svg>
      </button>

      <template v-if="appWindow">
        <!-- 最小化 -->
        <button class="titlebar-btn icon-btn window-btn" title="最小化" aria-label="最小化" @click="minimize">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <line x1="2" y1="6" x2="10" y2="6" />
          </svg>
        </button>

        <!-- 最大化/还原 -->
        <button
          class="titlebar-btn icon-btn window-btn"
          :title="isMaximized ? '还原' : '最大化'"
          :aria-label="isMaximized ? '还原' : '最大化'"
          @click="toggleMaximize"
        >
          <svg v-if="!isMaximized" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <rect x="2" y="2" width="8" height="8" rx="1" />
          </svg>
          <svg v-else width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <rect x="2" y="4" width="7" height="7" rx="1" />
            <path d="M4 2h6v6" />
          </svg>
        </button>

        <!-- 关闭 -->
        <button class="titlebar-btn icon-btn window-btn close-btn" title="关闭" aria-label="关闭" @click="close">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <line x1="2" y1="2" x2="10" y2="10" />
            <line x1="10" y1="2" x2="2" y2="10" />
          </svg>
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.titlebar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  /* 高度跟着字号缩放：里面的「工作区」开关按 --control-h-md 画，字号调大后也要装得下 */
  height: calc(36px * var(--font-scale, 1));
  background: var(--bg-chrome);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
  user-select: none;
  -webkit-user-select: none;
}

.menu-bar,
.titlebar-right {
  display: flex;
  align-items: center;
}

.workspace-toggle {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: var(--control-h-md);
  margin-left: var(--space-2);
  padding: 0 var(--space-3) 0 var(--space-2);
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--fg-secondary);
  font-size: calc(12px * var(--font-scale, 1));
  font-weight: 600;
  transition:
    background-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}

.workspace-toggle:hover {
  background: var(--bg-hover);
  color: var(--fg);
}

.workspace-toggle.active {
  background: var(--primary-soft);
  color: var(--primary);
}

/* 标题栏按钮：图标按钮的放大版，和标题栏一样高（都随字号缩放）；窗口控制不带圆角。
   高度要写具体值：上一层容器的高度是自适应的，写 100% 会塌成图标那么高 */
.titlebar-btn {
  width: calc(36px * var(--font-scale, 1));
  height: calc(36px * var(--font-scale, 1));
  border-radius: 0;
  color: var(--fg-secondary);
}

.titlebar-btn:hover,
.titlebar-btn.active {
  background: var(--bg-hover);
  color: var(--fg-strong);
}

.window-btn svg {
  width: calc(12px * var(--font-scale, 1));
  height: calc(12px * var(--font-scale, 1));
}

/* 有意仿系统标题栏的关闭按钮：悬停是实心红底 + 浅色叉，
   和 .icon-btn.danger 的「浅红底、红字」不是一套——那是给界面里的删除类按钮用的 */
.close-btn:hover {
  background: var(--danger-strong);
  color: var(--fg-strong);
}
</style>
