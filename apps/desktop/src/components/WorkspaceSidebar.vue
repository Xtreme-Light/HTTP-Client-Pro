<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useWorkspaceStore, type FileEntry, type WorkspaceRoot } from '../stores/workspace';
import { getFs } from '../lib/backend/fs';
import { relocatePath } from '../lib/path';
import {
  FILE_SORT_FIELDS,
  loadFileSort,
  saveFileSort,
  sortFileEntries,
  type FileSortField,
  type FileSortOrder,
} from '../lib/fileSort';
import { useContextMenu, type MenuAnchor } from '../composables/useContextMenu';
import { showAlert, showConfirm } from '../composables/useDialogs';
import { requireFs } from '../composables/useFileSystem';
import BaseModal from './BaseModal.vue';
import FileTreeNode from './FileTreeNode.vue';
import TreeNodeRow from './TreeNodeRow.vue';

const workspaceStore = useWorkspaceStore();
const fs = getFs();

/** 展开的目录路径集合 */
const expandedDirs = ref<Set<string>>(new Set());
/** 目录树容器（空白区域右键时定位所属根目录） */
const treeEl = ref<HTMLElement>();
/** 目录内容缓存 */
const dirCache = ref<Map<string, FileEntry[]>>(new Map());
/** 文件排序方式（默认名称降序），持久化到 localStorage */
const initialSort = loadFileSort();
const sortField = ref<FileSortField>(initialSort.field);
const sortOrder = ref<FileSortOrder>(initialSort.order);
/** 新建文件对话框 */
const showNewFile = ref(false);
const newFileParent = ref('');
const newFileName = ref('');
/** 新建文件夹对话框 */
const showNewDir = ref(false);
const newDirParent = ref('');
const newDirName = ref('');
/** 重命名对话框 */
const showRename = ref(false);
const renameOldPath = ref('');
const renameNewName = ref('');
/** 重命名目标是否为目录 — 目录不参与扩展名补全 */
const renameIsDir = ref(false);
/** 对话框里的错误提示（名称不合法 / 文件系统报错）；对话框保持打开，用户可以改名重试 */
const dialogError = ref('');

const roots = computed(() => workspaceStore.roots);

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 根目录在磁盘上的目录名 — 根的显示名可能是别名（如 Default），重命名时要拿真实目录名 */
function rootDirName(root: WorkspaceRoot): string {
  return root.path.split('/').pop() || root.name;
}

/** 应用当前排序方式后的目录缓存 — 渲染树时统一走这份数据 */
const sortedDirCache = computed(() => {
  const sort = { field: sortField.value, order: sortOrder.value };
  const out = new Map<string, FileEntry[]>();
  for (const [path, items] of dirCache.value) {
    out.set(path, sortFileEntries(items, sort));
  }
  return out;
});

function toggleSortOrder() {
  sortOrder.value = sortOrder.value === 'desc' ? 'asc' : 'desc';
}

const sortOrderTitle = computed(() => (sortOrder.value === 'desc' ? '降序（点击切换为升序）' : '升序（点击切换为降序）'));

watch([sortField, sortOrder], () => {
  saveFileSort({ field: sortField.value, order: sortOrder.value });
});

async function loadDir(path: string): Promise<FileEntry[]> {
  if (!fs) return [];
  if (dirCache.value.has(path)) {
    return dirCache.value.get(path)!;
  }
  try {
    const items = await fs.listDir(path);
    dirCache.value.set(path, items);
    return items;
  } catch (e) {
    console.error('Failed to load dir:', e);
    return [];
  }
}

async function toggleDir(path: string) {
  const newSet = new Set(expandedDirs.value);
  if (newSet.has(path)) {
    newSet.delete(path);
  } else {
    newSet.add(path);
    // 展开时强制重新读取目录，避免使用启动期或外部变更前的过期缓存
    dirCache.value.delete(path);
    await loadDir(path);
  }
  expandedDirs.value = newSet;
}

async function refreshDir(path: string) {
  dirCache.value.delete(path);
  if (expandedDirs.value.has(path)) {
    await loadDir(path);
  }
}

/** 失效全部目录缓存并重新加载已展开的目录（文件系统外部变更时使用） */
async function refreshTree() {
  const expanded = [...expandedDirs.value];
  dirCache.value = new Map();
  for (const path of expanded) {
    await loadDir(path);
  }
}

async function onFileClick(entry: FileEntry) {
  if (entry.isDir) {
    await toggleDir(entry.path);
  } else {
    await openFile(entry);
  }
}

/* ================= 右键菜单 ================= */

interface EntryMenuData { path: string; name: string; isDir: boolean }
interface BlankMenuData { rootPath: string | null }

const {
  isOpen: entryMenuOpen,
  data: entryMenuData,
  menuEl: entryMenuEl,
  menuBind: entryMenuBind,
  open: openEntryMenu,
  close: closeEntryMenu,
} = useContextMenu<EntryMenuData>();

const {
  isOpen: blankMenuOpen,
  data: blankMenuData,
  menuEl: blankMenuEl,
  menuBind: blankMenuBind,
  open: openBlankMenu,
  close: closeBlankMenu,
} = useContextMenu<BlankMenuData>();

function closeContextMenus() {
  closeEntryMenu();
  closeBlankMenu();
}

/** 条目右键：鼠标落在鼠标处；键盘（菜单键 / Shift+F10）挂在该行下方并把焦点移进菜单 */
function onEntryContextMenu(
  entry: { path: string; name: string; isDir: boolean },
  anchor: MenuAnchor,
  keyboard: boolean,
) {
  void openEntryMenu(anchor, { path: entry.path, name: entry.name, isDir: entry.isDir }, { focus: keyboard });
}

/** 空白区域右键 — 根据点击位置定位所属根目录，否则取第一个根目录 */
function onBlankContextMenu(e: MouseEvent) {
  e.preventDefault();
  let rootPath: string | null = null;
  if (treeEl.value && workspaceStore.roots.length > 0) {
    const nodes = treeEl.value.querySelectorAll<HTMLElement>('[data-root-path]');
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
        rootPath = node.dataset.rootPath ?? null;
        break;
      }
    }
  }
  rootPath ??= workspaceStore.roots[0]?.path ?? null;
  void openBlankMenu({ kind: 'point', x: e.clientX, y: e.clientY }, { rootPath });
}

async function openFile(entry: FileEntry) {
  if (!fs) return;
  try {
    const content = await fs.readFile(entry.path);
    await workspaceStore.openFile(entry.path, entry.name, content);
  } catch (e) {
    console.error('Failed to read file:', e);
    void showAlert(`无法读取「${entry.name}」：${messageOf(e)}`, {
      title: '无法打开文件',
      hint: '请确认文件仍然存在且有读取权限，然后重新打开。',
    });
  }
}

async function importDirectory() {
  const fs = requireFs('引入文件夹');
  if (!fs) return;
  try {
    const dir = await fs.pickDirectory();
    if (dir) {
      workspaceStore.addRoot(dir, undefined, true);
      await toggleDir(dir);
    }
  } catch (e) {
    console.error('Failed to import directory:', e);
    // 选择框打不开时用户什么也看不到，必须说出来
    void showAlert(`无法打开文件夹选择框：${messageOf(e)}`, {
      title: '引入文件夹失败',
      hint: '稍后重试；如果一直失败，重新启动应用后再试。',
    });
  }
}

/** 新建文件的父目录：目录本身 / 文件所在目录 */
function parentDirOf(path: string, isDir: boolean): string {
  return isDir ? path : path.substring(0, path.lastIndexOf('/'));
}

function startNewFile(path: string, isDir: boolean) {
  if (!requireFs('新建文件')) return;
  newFileParent.value = parentDirOf(path, isDir);
  newFileName.value = '';
  dialogError.value = '';
  showNewFile.value = true;
  closeContextMenus();
}

async function confirmNewFile() {
  if (!fs || !newFileName.value.trim()) return;
  const name = newFileName.value.trim();
  const fileName = name.endsWith('.http') || name.includes('.') ? name : `${name}.http`;
  const fullPath = `${newFileParent.value}/${fileName}`;
  try {
    await fs.createFile(fullPath);
    await refreshDir(newFileParent.value);
    showNewFile.value = false;
  } catch (e) {
    dialogError.value = `无法创建「${fileName}」：${messageOf(e)}。请换个名称，或确认对该文件夹有写入权限。`;
  }
}

function startNewDir(path: string, isDir: boolean) {
  if (!requireFs('新建文件夹')) return;
  newDirParent.value = parentDirOf(path, isDir);
  newDirName.value = '';
  dialogError.value = '';
  showNewDir.value = true;
  closeContextMenus();
}

async function confirmNewDir() {
  if (!fs || !newDirName.value.trim()) return;
  const dirName = newDirName.value.trim();
  const fullPath = `${newDirParent.value}/${dirName}`;
  try {
    await fs.createDir(fullPath);
    await refreshDir(newDirParent.value);
    showNewDir.value = false;
  } catch (e) {
    dialogError.value = `无法创建文件夹「${dirName}」：${messageOf(e)}。请换个名称，或确认对该文件夹有写入权限。`;
  }
}

function startRename(path: string, name: string, isDir = false) {
  if (!requireFs('重命名')) return;
  renameOldPath.value = path;
  renameNewName.value = name;
  renameIsDir.value = isDir;
  dialogError.value = '';
  showRename.value = true;
  closeContextMenus();
}

/** 文件名中的扩展名（含点）；没有则为空串 */
function extensionOf(name: string): string {
  const m = /\.[^./\\]+$/.exec(name);
  return m ? m[0] : '';
}

/**
 * 重命名后的新名字 — 与「新建文件」的约定一致：文件没写扩展名时沿用原扩展名。
 * 只输 `login` 是把 `Untitled.http` 改成 `login.http`，而不是把扩展名弄丢。
 */
function resolvedRenameName(newName: string): string {
  if (renameIsDir.value || extensionOf(newName)) return newName;
  return newName + extensionOf(renameOldPath.value.split('/').pop() ?? '');
}

/** 新名字是否与同目录下另一个条目重名（不区分大小写） */
async function renameTargetExists(parentPath: string, oldPath: string, newName: string): Promise<boolean> {
  const entries = await fs!.listDir(parentPath).catch(() => [] as FileEntry[]);
  return entries.some((e) => e.path !== oldPath && e.name.toLowerCase() === newName.toLowerCase());
}

async function confirmRename() {
  if (!fs || !renameNewName.value.trim()) return;
  const oldPath = renameOldPath.value;
  const newName = resolvedRenameName(renameNewName.value.trim());
  const parentPath = oldPath.substring(0, oldPath.lastIndexOf('/'));
  const newPath = `${parentPath}/${newName}`;
  // 重命名只改名字：带分隔符会变成移动文件（`../x` 甚至移出工作区）
  if (newName.includes('/') || newName.includes('\\')) {
    dialogError.value = '名称不能包含路径分隔符（/ 或 \\），请只输入新的名称。';
    return;
  }
  if (newPath === oldPath) {
    showRename.value = false;
    return;
  }
  try {
    // rename 会直接替换同名目标（内容被覆盖且无法恢复），动手前先拦下
    if (await renameTargetExists(parentPath, oldPath, newName)) {
      dialogError.value = `「${newName}」已存在，请换一个名称。`;
      return;
    }
    await fs.renamePath(oldPath, newPath);
    // 目录重命名：展开状态跟随新路径，否则树刷新后会变回折叠
    expandedDirs.value = new Set(
      [...expandedDirs.value].map((p) => relocatePath(p, oldPath, newPath) ?? p),
    );
    // 已打开的标签页 / 工作区根 / 请求集合都要跟着新路径走
    workspaceStore.syncRenamedPath(oldPath, newPath);
    workspaceStore.notifyFsChange();
    showRename.value = false;
  } catch (e) {
    dialogError.value = `无法重命名为「${newName}」：${messageOf(e)}`;
  }
}

async function confirmDelete(path: string, isDir: boolean) {
  const fs = requireFs('删除');
  if (!fs) return;
  // 和其它菜单项一样先收起菜单：否则它会一直留在确认框后面，
  // 确认框关掉后焦点也回不到被右键的那一行
  closeContextMenus();
  const what = isDir ? '目录' : '文件';
  const confirmed = await showConfirm(`将删除该${what}${isDir ? '及其中的全部内容' : ''}，删除后无法恢复。`, {
    title: `确认删除${what}`,
    confirmText: '删除',
    danger: true,
    hint: '已保存的标签页会随之关闭；有未保存修改的标签页会保留，保存时文件会被重新创建。',
  });
  if (!confirmed) return;
  try {
    await fs.deleteFile(path);
    // 已保存的标签页随之关闭；有未保存修改的保留（保存时文件会被重新创建）
    workspaceStore.forgetDeletedPath(path);
    expandedDirs.value = new Set(
      [...expandedDirs.value].filter((p) => p !== path && !p.startsWith(`${path}/`)),
    );
    workspaceStore.notifyFsChange();
  } catch (e) {
    void showAlert(`无法删除「${path.split('/').pop() || what}」：${messageOf(e)}`, {
      title: '删除失败',
      hint: '请确认该条目仍然存在，且你有删除它的权限。',
    });
  }
}

/* ---- 菜单项（数据来自当前打开的菜单） ---- */

function startNewFileFromMenu() {
  const menu = entryMenuData.value;
  if (!menu) return;
  startNewFile(menu.path, menu.isDir);
}

function startNewDirFromMenu() {
  const menu = entryMenuData.value;
  if (!menu) return;
  startNewDir(menu.path, menu.isDir);
}

function startRenameFromMenu() {
  const menu = entryMenuData.value;
  if (!menu) return;
  startRename(menu.path, menu.name, menu.isDir);
}

function confirmDeleteFromMenu() {
  const menu = entryMenuData.value;
  if (!menu) return;
  void confirmDelete(menu.path, menu.isDir);
}

function startNewFileFromBlank() {
  const rootPath = blankMenuData.value?.rootPath;
  if (!rootPath) return;
  startNewFile(rootPath, true);
}

function startNewDirFromBlank() {
  const rootPath = blankMenuData.value?.rootPath;
  if (!rootPath) return;
  startNewDir(rootPath, true);
}

function importFromBlankMenu() {
  closeContextMenus();
  void importDirectory();
}

function removeRoot(id: string) {
  workspaceStore.removeRoot(id);
}

function getDirEntries(path: string): FileEntry[] {
  return sortedDirCache.value.get(path) ?? [];
}

onMounted(async () => {
  workspaceStore.load();
  if (fs && workspaceStore.roots.length === 0) {
    try {
      const defaultPath = await fs.getDefaultWorkspace();
      workspaceStore.addRoot(defaultPath, 'Default');
    } catch (e) {
      console.error('Failed to init default workspace:', e);
    }
  }
  // 目录内容在展开时按需加载（见 toggleDir），不在此处预加载，
  // 避免把过期缓存带进首屏。
});

// 文件系统变更（保存 / 新建 / 删除）→ 刷新目录树
watch(() => workspaceStore.fsRevision, () => { void refreshTree(); });
</script>

<template>
  <div class="workspace-sidebar" @contextmenu="onBlankContextMenu">
    <div class="panel-header">
      <span class="panel-title">工作区</span>
      <button
        class="icon-btn bordered"
        title="引入文件夹"
        aria-label="引入文件夹"
        @click="importDirectory"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
          <path d="M8 3.5v9M3.5 8h9" />
        </svg>
      </button>
    </div>

    <div class="sidebar-sort">
      <label class="sort-label" for="file-sort-field">排序</label>
      <select id="file-sort-field" v-model="sortField" class="select select-sm sort-select" title="文件排序方式">
        <option v-for="f in FILE_SORT_FIELDS" :key="f.id" :value="f.id">{{ f.label }}</option>
      </select>
      <button
        class="icon-btn bordered sort-order-btn"
        :title="sortOrderTitle"
        :aria-label="sortOrderTitle"
        @click="toggleSortOrder"
      >
        {{ sortOrder === 'desc' ? '↓' : '↑' }}
      </button>
    </div>

    <div ref="treeEl" class="tree-container" role="tree" aria-label="工作区文件">
      <div v-for="root in roots" :key="root.id" class="root-item" :data-root-path="root.path">
        <TreeNodeRow
          class="root-node"
          :name="root.name"
          :depth="1"
          is-dir
          :expanded="expandedDirs.has(root.path)"
          :title="root.path"
          @activate="toggleDir(root.path)"
          @context-menu="(anchor, keyboard) => onEntryContextMenu({ name: rootDirName(root), path: root.path, isDir: true }, anchor, keyboard)"
        >
          <template #actions>
            <button
              class="icon-btn danger remove-root-btn"
              title="从工作区移除"
              :aria-label="`从工作区移除 ${root.name}`"
              @click.stop="removeRoot(root.id)"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <line x1="3" y1="3" x2="9" y2="9" />
                <line x1="9" y1="3" x2="3" y2="9" />
              </svg>
            </button>
          </template>
        </TreeNodeRow>

        <div v-if="expandedDirs.has(root.path)" class="children" role="group">
          <FileTreeNode
            v-for="entry in getDirEntries(root.path)"
            :key="entry.path"
            :entry="entry"
            :expanded-dirs="expandedDirs"
            :dir-cache="sortedDirCache"
            :active-path="workspaceStore.activeTabPath"
            @file-click="onFileClick"
            @context-menu="onEntryContextMenu"
          />
          <div v-if="getDirEntries(root.path).length === 0" class="empty-dir">（空）</div>
        </div>
      </div>
    </div>

    <!-- 条目右键菜单 -->
    <div v-if="entryMenuOpen" ref="entryMenuEl" class="menu" v-bind="entryMenuBind">
      <button class="menu-item" role="menuitem" @click="startNewFileFromMenu">新建文件</button>
      <button class="menu-item" role="menuitem" @click="startNewDirFromMenu">新建文件夹</button>
      <button class="menu-item" role="menuitem" @click="startRenameFromMenu">重命名</button>
      <div class="menu-sep" role="separator" />
      <button class="menu-item danger" role="menuitem" @click="confirmDeleteFromMenu">删除</button>
    </div>

    <!-- 空白区域右键菜单 -->
    <div v-if="blankMenuOpen" ref="blankMenuEl" class="menu" v-bind="blankMenuBind">
      <button v-if="blankMenuData?.rootPath" class="menu-item" role="menuitem" @click="startNewFileFromBlank">新建文件</button>
      <button v-if="blankMenuData?.rootPath" class="menu-item" role="menuitem" @click="startNewDirFromBlank">新建文件夹</button>
      <button class="menu-item" role="menuitem" @click="importFromBlankMenu">引入文件夹</button>
    </div>

    <!-- 新建文件对话框 -->
    <BaseModal :open="showNewFile" title="新建文件" @close="showNewFile = false">
      <div class="field">
        <label class="field-label" for="new-file-name">文件名</label>
        <input
          id="new-file-name"
          v-model="newFileName"
          class="input"
          placeholder="filename.http"
          autofocus
          @keyup.enter="confirmNewFile"
        >
        <p v-if="dialogError" class="field-error" role="alert">{{ dialogError }}</p>
      </div>
      <template #actions>
        <button class="btn" @click="showNewFile = false">取消</button>
        <button class="btn btn-primary" :disabled="!newFileName.trim()" @click="confirmNewFile">创建</button>
      </template>
    </BaseModal>

    <!-- 新建文件夹对话框 -->
    <BaseModal :open="showNewDir" title="新建文件夹" @close="showNewDir = false">
      <div class="field">
        <label class="field-label" for="new-dir-name">文件夹名称</label>
        <input
          id="new-dir-name"
          v-model="newDirName"
          class="input"
          placeholder="folder-name"
          autofocus
          @keyup.enter="confirmNewDir"
        >
        <p v-if="dialogError" class="field-error" role="alert">{{ dialogError }}</p>
      </div>
      <template #actions>
        <button class="btn" @click="showNewDir = false">取消</button>
        <button class="btn btn-primary" :disabled="!newDirName.trim()" @click="confirmNewDir">创建</button>
      </template>
    </BaseModal>

    <!-- 重命名对话框 -->
    <BaseModal :open="showRename" title="重命名" @close="showRename = false">
      <div class="field">
        <label class="field-label" for="rename-name">{{ renameIsDir ? '文件夹名称' : '文件名' }}</label>
        <input
          id="rename-name"
          v-model="renameNewName"
          class="input"
          autofocus
          @keyup.enter="confirmRename"
        >
        <p v-if="dialogError" class="field-error" role="alert">{{ dialogError }}</p>
      </div>
      <template #actions>
        <button class="btn" @click="showRename = false">取消</button>
        <button class="btn btn-primary" :disabled="!renameNewName.trim()" @click="confirmRename">重命名</button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.workspace-sidebar {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-panel);
  overflow: hidden;
  user-select: none;
}

.sidebar-sort {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-1) var(--space-2);
  border-bottom: 1px solid var(--border);
}

.sort-label {
  flex-shrink: 0;
  color: var(--fg-muted);
  font-size: calc(11px * var(--font-scale, 1));
}

.sort-order-btn {
  flex-shrink: 0;
}

.tree-container {
  flex: 1;
  overflow: auto;
  padding: var(--space-1) 0;
}

.root-item {
  margin-bottom: 2px;
}

/* 工作区根目录的名称加粗（行本身在 TreeNodeRow 里） */
.root-node :deep(.name) {
  font-weight: 600;
}

.empty-dir {
  color: var(--fg-muted);
  font-size: calc(11px * var(--font-scale, 1));
  font-style: italic;
  line-height: var(--control-h-md);
  user-select: none;
}
</style>
