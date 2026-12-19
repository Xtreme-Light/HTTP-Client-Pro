<script setup lang="ts">
/**
 * TreeNodeRow — 文件树的每一行（工作区根目录与子条目共用）。
 * 只负责一行的外观、键盘操作与点击 / 右键事件；展开状态、数据加载都在调用方。
 */
import { computed, ref } from 'vue';
import { isContextMenuKey, type MenuAnchor } from '../composables/useContextMenu';

const props = withDefaults(defineProps<{
  name: string;
  /** 缩进层级：1 = 顶层 */
  depth: number;
  isDir: boolean;
  /** 目录是否展开 */
  expanded?: boolean;
  /** 文件图标：文本文件 / 其它文件 */
  fileKind?: 'text' | 'other';
  /** 悬停提示，缺省与 name 相同 */
  title?: string;
  /** 这个文件正是当前标签页里打开的那个（读屏软件报「当前项」，行底色略亮） */
  current?: boolean;
}>(), { expanded: false, fileKind: 'text', title: undefined, current: false });

const emit = defineEmits<{
  /** 点击或键盘激活：目录切换展开，文件打开 */
  (e: 'activate'): void;
  /** 请求打开右键菜单。鼠标 → 落在鼠标处；键盘 → 挂在本行下方并把焦点移进菜单 */
  (e: 'context-menu', anchor: MenuAnchor, keyboard: boolean): void;
}>();

const rowEl = ref<HTMLElement | null>(null);

function onKeydown(e: KeyboardEvent) {
  if (isContextMenuKey(e)) {
    e.preventDefault();
    if (rowEl.value) emit('context-menu', { kind: 'below', el: rowEl.value, align: 'start' }, true);
    return;
  }
  switch (e.key) {
    case 'Enter':
    case ' ':
      e.preventDefault();
      emit('activate');
      return;
    case 'ArrowRight':
      // → 展开目录（已展开则不处理）
      if (props.isDir && !props.expanded) {
        e.preventDefault();
        emit('activate');
      }
      return;
    case 'ArrowLeft':
      // ← 收起目录（已收起则不处理）
      if (props.isDir && props.expanded) {
        e.preventDefault();
        emit('activate');
      }
      return;
    default:
  }
}

function onContextMenu(e: MouseEvent) {
  e.preventDefault();
  e.stopPropagation();
  emit('context-menu', { kind: 'point', x: e.clientX, y: e.clientY }, false);
}
</script>

<template>
  <div
    ref="rowEl"
    class="tree-node"
    role="treeitem"
    :aria-level="depth"
    :aria-expanded="isDir ? (expanded ? 'true' : 'false') : undefined"
    :tabindex="0"
    :title="title ?? name"
    :aria-current="current ? 'true' : undefined"
    :style="{ paddingLeft: 8 + (depth - 1) * 16 + 'px' }"
    @click="emit('activate')"
    @keydown="onKeydown"
    @contextmenu="onContextMenu"
  >
    <svg
      v-if="isDir"
      class="toggle"
      :class="{ expanded }"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <span v-else class="toggle-placeholder" aria-hidden="true" />

    <svg v-if="isDir" class="file-icon folder-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1.75 4.25A1.25 1.25 0 0 1 3 3h3.1c.33 0 .65.13.88.37L8.2 4.6H13a1.25 1.25 0 0 1 1.25 1.25v6.15A1.25 1.25 0 0 1 13 13.25H3a1.25 1.25 0 0 1-1.25-1.25z" fill="currentColor" opacity=".28" />
      <path d="M1.75 4.25A1.25 1.25 0 0 1 3 3h3.1c.33 0 .65.13.88.37L8.2 4.6H13a1.25 1.25 0 0 1 1.25 1.25v6.15A1.25 1.25 0 0 1 13 13.25H3a1.25 1.25 0 0 1-1.25-1.25z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
    </svg>
    <svg v-else-if="fileKind === 'text'" class="file-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 1.75h5.1L12.25 4.9V13.5a.75.75 0 0 1-.75.75H4a.75.75 0 0 1-.75-.75V2.5a.75.75 0 0 1 .75-.75z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
      <path d="M9 1.9V5h3.1M5.5 8h5M5.5 10.5h3.5" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <svg v-else class="file-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.9 13.6 4.9v6.2L8 14.1 2.4 11.1V4.9zM2.6 5 8 7.9 13.4 5M8 7.9v6" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <span class="name truncate">{{ name }}</span>

    <!-- 行尾操作：平时隐藏，悬停或键盘聚焦到本行时出现；占位常驻，行高不跳动 -->
    <span class="tree-node-actions">
      <slot name="actions" />
    </span>
  </div>
</template>

<style scoped>
.tree-node {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  height: var(--control-h-md);
  padding-right: var(--space-2);
  color: var(--fg);
  cursor: pointer;
  user-select: none;
  transition: background-color var(--dur-fast) var(--ease-out);
}

.tree-node:hover {
  background: var(--bg-hover);
}

/* 当前打开的文件：常亮一层底色，一眼看得到标签页对应树里的哪一行 */
.tree-node[aria-current='true'] {
  background: var(--bg-active);
  color: var(--fg-strong);
}

.tree-node:focus-visible {
  outline-offset: -2px;
}

.toggle {
  flex: none;
  width: calc(12px * var(--font-scale, 1));
  height: calc(12px * var(--font-scale, 1));
  color: var(--fg-muted);
  transition: transform var(--dur-fast) var(--ease-out);
}

.toggle.expanded {
  transform: rotate(90deg);
}

.toggle-placeholder {
  flex: none;
  width: calc(12px * var(--font-scale, 1));
}

.file-icon {
  flex: none;
  width: calc(14px * var(--font-scale, 1));
  height: calc(14px * var(--font-scale, 1));
  color: var(--fg-muted);
}

.folder-icon {
  color: var(--fg-secondary);
}

.name {
  flex: 1;
}

.tree-node:not(:hover):not(:focus-within) .tree-node-actions {
  visibility: hidden;
}

.tree-node-actions {
  display: inline-flex;
  align-items: center;
  flex: none;
}
</style>
