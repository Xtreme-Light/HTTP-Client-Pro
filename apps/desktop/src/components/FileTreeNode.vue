<script setup lang="ts">
/**
 * FileTreeNode — 文件树的递归节点。一行的外观与键盘操作在 TreeNodeRow 里，
 * 这里只负责展开子目录、把事件逐层往上传。
 */
import type { FileEntry } from '../stores/workspace';
import type { MenuAnchor } from '../composables/useContextMenu';
import TreeNodeRow from './TreeNodeRow.vue';

const props = defineProps<{
  entry: FileEntry;
  expandedDirs: Set<string>;
  dirCache: Map<string, FileEntry[]>;
  /** 相对工作区根目录的层级，根下的第一层为 1 */
  level?: number;
  /** 当前标签页打开的文件路径；与 entry.path 相同的那一行标为「当前项」 */
  activePath?: string | null;
}>();

const emit = defineEmits<{
  /** 点击或键盘激活：目录切换展开，文件打开 */
  'file-click': [entry: FileEntry];
  'context-menu': [entry: FileEntry, anchor: MenuAnchor, keyboard: boolean];
}>();

const TEXT_EXTENSIONS = ['.http', '.md', '.txt', '.json', '.yaml', '.yml', '.xml', '.csv', '.log', '.ts', '.js', '.vue', '.rs'];

function isTextFile(name: string): boolean {
  const lower = name.toLowerCase();
  return TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function getEntries(path: string): FileEntry[] {
  return props.dirCache.get(path) ?? [];
}
</script>

<template>
  <div class="tree-node-wrapper">
    <TreeNodeRow
      :name="entry.name"
      :depth="(props.level ?? 1) + 1"
      :is-dir="entry.isDir"
      :expanded="expandedDirs.has(entry.path)"
      :file-kind="isTextFile(entry.name) ? 'text' : 'other'"
      :current="entry.path === props.activePath"
      @activate="$emit('file-click', props.entry)"
      @context-menu="(anchor, keyboard) => $emit('context-menu', props.entry, anchor, keyboard)"
    />
    <div
      v-if="entry.isDir && expandedDirs.has(entry.path)"
      class="children"
      role="group"
    >
      <FileTreeNode
        v-for="child in getEntries(entry.path)"
        :key="child.path"
        :entry="child"
        :expanded-dirs="expandedDirs"
        :dir-cache="dirCache"
        :level="(props.level ?? 1) + 1"
        :active-path="props.activePath"
        @file-click="(child) => $emit('file-click', child)"
        @context-menu="(child, anchor, keyboard) => $emit('context-menu', child, anchor, keyboard)"
      />
      <div
        v-if="getEntries(entry.path).length === 0"
        class="empty-dir"
        :style="{ paddingLeft: 8 + (props.level ?? 1) * 16 + 'px' }"
      >
        （空）
      </div>
    </div>
  </div>
</template>

<style scoped>
.empty-dir {
  color: var(--fg-muted);
  font-size: calc(11px * var(--font-scale, 1));
  font-style: italic;
  line-height: var(--control-h-md);
  user-select: none;
}
</style>
