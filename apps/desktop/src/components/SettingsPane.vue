<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useWorkspaceStore } from '../stores/workspace';
import {
  useSettingsStore,
  MAX_TABS_MAX,
  MAX_TABS_MIN,
  type SettingsSnapshot,
  type TabLayout,
  type TabPosition,
} from '../stores/settings';
import {
  EDITOR_SCHEME_FOLLOW,
  EDITOR_SCHEMES,
  UI_THEMES,
  getEditorScheme,
  type UiTheme,
} from '../lib/themes';
import { KEYMAP_SCHEME_LIST, SHORTCUT_ACTIONS, formatBinding, getKeymapScheme } from '../lib/keymaps';
import { FONT_SIZES, SYSTEM_FONTS, buildUiFontStack, isFontAvailable } from '../lib/fonts';
import {
  UPDATE_SOURCE_LABELS,
  fetchChangelog,
  getAppVersion,
  type ChangelogEntry,
  type UpdateSource,
} from '../lib/updates';

const workspaceStore = useWorkspaceStore();
const settings = useSettingsStore();

const SETTINGS_TAB_PATH = '__settings__';

type MenuKey = 'appearance' | 'editor' | 'tabs' | 'shortcuts' | 'about';

const activeMenu = ref<MenuKey>('appearance');

const menus: { key: MenuKey; label: string }[] = [
  { key: 'appearance', label: '外观' },
  { key: 'editor', label: '编辑器' },
  { key: 'tabs', label: '标签页' },
  { key: 'shortcuts', label: '快捷键' },
  { key: 'about', label: '关于我们' },
];

/* ---------------- 标签页设置 ---------------- */

const tabPositionOptions: { value: TabPosition; label: string }[] = [
  { value: 'top', label: '头部（默认）' },
  { value: 'left', label: '左侧' },
  { value: 'right', label: '右侧' },
];

const tabLayoutOptions: { value: TabLayout; label: string }[] = [
  { value: 'single', label: '单行：超出横向滚动' },
  { value: 'multi', label: '多行：自动换行显示' },
];

/** 标签栏空白处右键「标签页设置…」直达此配置区 */
function onOpenTabSettings() {
  activeMenu.value = 'tabs';
}

onMounted(() => {
  window.addEventListener('app:open-tab-settings', onOpenTabSettings);
});

onUnmounted(() => {
  window.removeEventListener('app:open-tab-settings', onOpenTabSettings);
});

/* ---------------- 快照 / 应用 / 关闭 ---------------- */

let snapshot: SettingsSnapshot = settings.snapshot();

onMounted(() => {
  // 打开设置时快照，未应用直接关闭则恢复
  snapshot = settings.snapshot();
});

const isDirty = computed(() => {
  const cur = settings.snapshot();
  return JSON.stringify(cur) !== JSON.stringify(snapshot);
});

function onApply() {
  settings.apply();
  snapshot = settings.snapshot();
}

function onClose() {
  if (isDirty.value) {
    settings.restore(snapshot);
  }
  workspaceStore.closeTab(SETTINGS_TAB_PATH);
}

function onApplyAndClose() {
  onApply();
  workspaceStore.closeTab(SETTINGS_TAB_PATH);
}

/* ---------------- 外观：主题 ---------------- */

/** 内置主题与开源主题分组 */
const builtinThemes = computed(() => UI_THEMES.filter((t) => t.builtin));
const openSourceThemes = computed(() => UI_THEMES.filter((t) => !t.builtin));

function selectTheme(t: UiTheme) {
  settings.themeId = t.id;
}

/* ---------------- 外观：编辑器 color scheme ---------------- */

const editorSchemeOptions = computed(() => {
  const followScheme = getEditorScheme(settings.theme.editorScheme);
  return [
    { id: EDITOR_SCHEME_FOLLOW, name: `跟随主题（${followScheme.name}）` },
    ...EDITOR_SCHEMES.map((s) => ({ id: s.id, name: s.name })),
  ];
});

/** 当前生效的 scheme（用于预览） */
const currentScheme = computed(() => settings.resolvedEditorScheme);

/* ---------------- 外观：字体 ---------------- */

const systemFontNames = SYSTEM_FONTS.map((f) => f.name);

const fontOptions = computed(() =>
  SYSTEM_FONTS.map((f) => ({
    ...f,
    available: isFontAvailable(f.name),
  })),
);

const fontSelect = computed<string>({
  get() {
    return settings.uiFont === '' || systemFontNames.includes(settings.uiFont)
      ? settings.uiFont
      : '__custom__';
  },
  set(v) {
    if (v !== '__custom__') settings.uiFont = v;
  },
});

/** 预览字体栈 */
const previewFontFamily = computed(() =>
  buildUiFontStack(settings.uiFont, settings.uiFontFallback),
);

/* ---------------- 快捷键 ---------------- */

const shortcutGroups = computed(() => {
  const groups: { name: string; items: typeof SHORTCUT_ACTIONS }[] = [];
  for (const action of SHORTCUT_ACTIONS) {
    let g = groups.find((x) => x.name === action.group);
    if (!g) {
      g = { name: action.group, items: [] };
      groups.push(g);
    }
    g.items.push(action);
  }
  return groups;
});

/** 当前选中的快捷键方案 */
const currentKeymap = computed(() => getKeymapScheme(settings.keymapScheme));

function bindingParts(binding: string): string[] {
  return formatBinding(binding).split('+');
}

/* ---------------- 关于我们：版本 / 更新源 / 更新日志 ---------------- */

const props = defineProps<{ /** 顶栏 / 此处的检查更新正在进行中（父组件持有状态） */ checkingUpdates?: boolean }>();

const emit = defineEmits<{ (e: 'check-updates'): void }>();

const appVersion = ref('');
const changelog = ref<ChangelogEntry[]>([]);
const changelogLoading = ref(false);
const changelogError = ref('');

const updateSourceOptions: { value: UpdateSource; label: string }[] = [
  { value: 'github', label: UPDATE_SOURCE_LABELS.github },
  { value: 'cnb', label: UPDATE_SOURCE_LABELS.cnb },
];

async function loadAbout() {
  appVersion.value = await getAppVersion().catch(() => '未知');
  await loadChangelog();
}

async function loadChangelog() {
  changelogLoading.value = true;
  changelogError.value = '';
  try {
    changelog.value = await fetchChangelog();
  } catch (e) {
    changelogError.value = e instanceof Error ? e.message : String(e);
  } finally {
    changelogLoading.value = false;
  }
}

onMounted(loadAbout);
</script>

<template>
  <div class="settings-pane">
    <div class="settings-layout">
      <!-- 左侧菜单 -->
      <nav class="settings-menu" aria-label="设置分区">
        <button
          v-for="m in menus"
          :key="m.key"
          class="settings-menu-item"
          :class="{ active: activeMenu === m.key }"
          :aria-current="activeMenu === m.key ? 'true' : undefined"
          @click="activeMenu = m.key"
        >
          {{ m.label }}
        </button>
      </nav>

      <!-- 右侧内容 -->
      <div class="settings-content">
        <!-- ============ 外观 ============ -->
        <div v-if="activeMenu === 'appearance'" class="settings-section">
          <h3 class="section-title">外观</h3>

          <div class="settings-grid">
            <!-- 主题 -->
            <div class="field col-6">
              <label class="field-label" for="setting-theme">主题</label>
              <select id="setting-theme" v-model="settings.themeId" class="select">
                <optgroup label="基础主题">
                  <option v-for="t in builtinThemes" :key="t.id" :value="t.id">{{ t.name }}</option>
                </optgroup>
                <optgroup label="开源主题">
                  <option v-for="t in openSourceThemes" :key="t.id" :value="t.id">{{ t.name }}</option>
                </optgroup>
              </select>
            </div>

            <!-- 编辑器 color scheme -->
            <div class="field col-6">
              <label class="field-label" for="setting-editor-scheme">编辑器颜色方案（Color Scheme）</label>
              <select id="setting-editor-scheme" v-model="settings.editorSchemeId" class="select">
                <option v-for="s in editorSchemeOptions" :key="s.id" :value="s.id">{{ s.name }}</option>
              </select>
              <div class="scheme-preview" :style="{ background: currentScheme.background }">
                <span :style="{ color: currentScheme.syntax.method, fontWeight: 'bold' }">POST</span>
                <span :style="{ color: currentScheme.syntax.url }">https://api.example.com/users</span>
                <span :style="{ color: currentScheme.syntax.headerName }">Content-Type</span><span :style="{ color: currentScheme.syntax.separator }">: </span><span :style="{ color: currentScheme.syntax.headerValue }">application/json</span>
                <span :style="{ color: currentScheme.syntax.comment }"># {{ currentScheme.name }}</span>
                <span
                  class="scheme-body"
                  :style="{ background: currentScheme.syntax.bodyBg, color: currentScheme.syntax.body }"
                >{"id": 1}</span>
              </div>
              <p class="field-hint">
                选择「跟随主题」时，编辑器配色随 UI 主题自动切换；也可独立指定。
              </p>
            </div>

            <!-- 卡片式主题预览 -->
            <div class="field col-12">
              <div class="field-label">主题预览</div>
              <!-- 一组里只能选一个：用单选语义，读屏软件会报「已选」 -->
              <div class="theme-grid" role="radiogroup" aria-label="主题">
                <button
                  v-for="t in UI_THEMES"
                  :key="t.id"
                  class="theme-card"
                  role="radio"
                  :class="{ active: settings.themeId === t.id }"
                  :aria-checked="settings.themeId === t.id ? 'true' : 'false'"
                  @click="selectTheme(t)"
                >
                  <div class="theme-preview" :style="{ background: t.vars['bg-base'] }">
                    <div
                      class="tp-title"
                      :style="{
                        background: t.vars['bg-chrome'],
                        borderBottom: `1px solid ${t.vars['border']}`,
                        color: t.vars['fg-muted'],
                      }"
                    >
                      HTTP Client Pro
                    </div>
                    <div class="tp-body">
                      <div class="tp-sidebar" :style="{ background: t.vars['bg-panel'] }">
                        <div
                          class="tp-item"
                          :style="{ background: t.vars['bg-active'], color: t.vars['fg-strong'] }"
                        >
                          request.http
                        </div>
                        <div class="tp-item" :style="{ color: t.vars['fg-muted'] }">env.json</div>
                      </div>
                      <div class="tp-editor">
                        <div class="tp-line">
                          <span :style="{ color: t.vars['syn-keyword'], fontWeight: 'bold' }">GET</span>
                          <span :style="{ color: t.vars['syn-url'] }">https://api.example.com</span>
                        </div>
                        <div class="tp-line" :style="{ color: t.vars['syn-comment'] }"># 请求头</div>
                        <div class="tp-line">
                          <span :style="{ color: t.vars['syn-keyword'] }">Accept</span><span :style="{ color: t.vars['fg-muted'] }">: </span><span :style="{ color: t.vars['syn-string'] }">application/json</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div class="theme-meta">
                    <span class="theme-name">{{ t.name }}</span>
                    <span class="theme-source">{{ t.source }}</span>
                  </div>
                </button>
              </div>
            </div>

            <!-- 字体 -->
            <div class="field col-12">
              <label class="field-label" for="setting-ui-font">界面字体</label>
              <div class="font-row">
                <select id="setting-ui-font" v-model="fontSelect" class="select">
                  <option value="">跟随系统默认</option>
                  <option
                    v-for="f in fontOptions"
                    :key="f.name"
                    :value="f.name"
                  >
                    {{ f.name }}（{{ f.hint }}{{ f.available ? '' : ' · 未检测到' }}）
                  </option>
                  <option v-if="fontSelect === '__custom__'" value="__custom__">自定义：{{ settings.uiFont }}</option>
                </select>
                <input
                  v-model="settings.uiFont"
                  class="input"
                  type="text"
                  placeholder="自定义字体名称，如 Inter"
                  aria-label="自定义字体名称"
                />
              </div>
              <p class="field-hint">作用于全部界面文字（含请求集合、Console）与编辑器；「跟随系统默认」时编辑器使用内置等宽字体。</p>
            </div>

            <div class="field col-6">
              <label class="field-label" for="setting-font-size">字体大小</label>
              <select id="setting-font-size" v-model="settings.fontSize" class="select">
                <option v-for="s in FONT_SIZES" :key="s" :value="s">{{ s }} px</option>
              </select>
              <p class="field-hint">以 13px 为基准等比缩放全站文字（界面、编辑器、请求集合、Console）。</p>
            </div>

            <div class="field col-6">
              <label class="field-label" for="setting-font-fallback">字体回退（Fallback）</label>
              <input
                id="setting-font-fallback"
                v-model="settings.uiFontFallback"
                class="input"
                type="text"
                placeholder="如：Arial, 'Noto Sans SC', sans-serif"
              />
              <p class="field-hint">主字体缺失时按顺序回退；留空则以系统无衬线字体兜底。</p>
            </div>

            <div class="field col-12">
              <div class="field-label">字体预览</div>
              <div class="font-preview" :style="{ fontFamily: previewFontFamily }">
                <div class="font-preview-main">HTTP Client Pro 界面字体预览 The quick brown fox jumps over the lazy dog.</div>
                <div class="font-preview-sub">0123456789 — {{ previewFontFamily }}</div>
              </div>
            </div>
          </div>
        </div>

        <!-- ============ 编辑器 ============ -->
        <div v-else-if="activeMenu === 'editor'" class="settings-section">
          <h3 class="section-title">编辑器</h3>

          <div class="settings-grid">
            <div class="field col-6">
              <label class="field-label" for="setting-line-wrap">行折叠（长行折行）</label>
              <select id="setting-line-wrap" v-model="settings.editorLineWrap" class="select">
                <option :value="true">开启：超出宽度的内容折行显示</option>
                <option :value="false">关闭：单行显示，横向滚动查看</option>
              </select>
              <p class="field-hint">默认开启。一行内容过长时自动换到下一行展示，不改变文件本身的内容。</p>
            </div>
          </div>
        </div>

        <!-- ============ 标签页 ============ -->
        <div v-else-if="activeMenu === 'tabs'" class="settings-section">
          <h3 class="section-title">标签页</h3>

          <div class="settings-grid">
            <div class="field col-6">
              <label class="field-label" for="setting-tab-position">标签页位置</label>
              <select id="setting-tab-position" v-model="settings.tabPosition" class="select">
                <option v-for="o in tabPositionOptions" :key="o.value" :value="o.value">
                  {{ o.label }}
                </option>
              </select>
              <p class="field-hint">标签栏显示在编辑器的头部、左侧或右侧，修改后立即生效并自动保存。</p>
            </div>

            <div class="field col-6">
              <label class="field-label" for="setting-tab-layout">标签页展示方式</label>
              <select
                id="setting-tab-layout"
                v-model="settings.tabLayout"
                class="select"
                :disabled="settings.tabPosition !== 'top'"
              >
                <option v-for="o in tabLayoutOptions" :key="o.value" :value="o.value">
                  {{ o.label }}
                </option>
              </select>
              <p class="field-hint">
                仅在位置为「头部」时生效；左侧 / 右侧固定为单列纵向滚动。
              </p>
            </div>

            <div class="field col-6">
              <label class="field-label" for="setting-max-tabs">最大标签页数量</label>
              <input
                id="setting-max-tabs"
                v-model.number="settings.maxTabs"
                class="input"
                type="number"
                :min="MAX_TABS_MIN"
                :max="MAX_TABS_MAX"
                step="1"
              />
              <p class="field-hint">
                范围 {{ MAX_TABS_MIN }} ~ {{ MAX_TABS_MAX }}，默认 5。超出上限时优先关闭最早打开的已保存标签页；
                若全部有未保存修改，则对其中修改时间最早的一个弹出保存询问（保存 / 不保存 / 取消打开）。
                设置与示例标签页不计入上限。
              </p>
            </div>
          </div>
        </div>

        <!-- ============ 快捷键 ============ -->
        <div v-else-if="activeMenu === 'shortcuts'" class="settings-section">
          <h3 class="section-title">快捷键</h3>

          <div class="settings-grid">
            <div class="field col-6">
              <label class="field-label" for="setting-keymap">快捷键方案</label>
              <select id="setting-keymap" v-model="settings.keymapScheme" class="select">
                <option v-for="s in KEYMAP_SCHEME_LIST" :key="s.id" :value="s.id">
                  {{ s.name }}
                </option>
              </select>
              <p class="field-hint">{{ currentKeymap.description }}</p>
            </div>
          </div>

          <div class="shortcut-groups">
            <div v-for="g in shortcutGroups" :key="g.name" class="shortcut-group">
              <div class="shortcut-group-title">{{ g.name }}</div>
              <table class="shortcut-table">
                <tbody>
                  <tr v-for="a in g.items" :key="a.id">
                    <td class="shortcut-label">{{ a.label }}</td>
                    <td class="shortcut-keys">
                      <template v-for="(p, i) in bindingParts(currentKeymap.bindings[a.id])" :key="i">
                        <kbd>{{ p }}</kbd>
                        <span v-if="i < bindingParts(currentKeymap.bindings[a.id]).length - 1" class="plus">+</span>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- ============ 关于 ============ -->
        <div v-else-if="activeMenu === 'about'" class="settings-section">
          <h3 class="section-title">关于我们</h3>

          <div class="settings-grid">
            <div class="field col-6">
              <div class="field-label">应用信息</div>
              <div class="about-app">
                <div class="about-name">HTTP Client Pro</div>
                <div class="about-version">版本 v{{ appVersion || '…' }}</div>
                <button
                  class="btn btn-sm about-check-btn"
                  :disabled="props.checkingUpdates"
                  aria-label="检查更新"
                  @click="emit('check-updates')"
                >
                  <span
                    v-if="props.checkingUpdates"
                    class="spinner spinner-sm"
                    role="status"
                    aria-label="正在检查更新"
                  ></span>
                  {{ props.checkingUpdates ? '检查中…' : '检查更新' }}
                </button>
              </div>
            </div>

            <div class="field col-6">
              <label class="field-label" for="setting-update-source">更新下载源</label>
              <select id="setting-update-source" v-model="settings.updateSource" class="select">
                <option v-for="o in updateSourceOptions" :key="o.value" :value="o.value">
                  {{ o.label }}
                </option>
              </select>
              <p class="field-hint">
                国内下载：如果 GitHub 下载较慢，可切换为 CNB 镜像下载桌面端安装包。
              </p>
            </div>

            <div class="field col-12">
              <div class="changelog-header">
                <div class="field-label">更新日志</div>
                <button class="btn btn-sm" :disabled="changelogLoading" @click="loadChangelog">
                  {{ changelogLoading ? '加载中…' : '刷新' }}
                </button>
              </div>
              <div class="changelog-list">
                <p v-if="changelogError" class="changelog-empty">
                  更新日志加载失败：{{ changelogError }}
                </p>
                <p v-else-if="!changelogLoading && changelog.length === 0" class="changelog-empty">
                  暂无发布版本
                </p>
                <div v-for="entry in changelog" :key="entry.tag" class="changelog-entry">
                  <div class="changelog-entry-title">
                    <span class="changelog-tag">{{ entry.tag }}</span>
                    <span class="changelog-name">{{ entry.name }}</span>
                    <span v-if="entry.date" class="changelog-date">{{ entry.date }}</span>
                  </div>
                  <pre class="changelog-body">{{ entry.body || '（无更新说明）' }}</pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部按钮 -->
    <div class="settings-actions">
      <span v-if="isDirty" class="dirty-hint">有未应用的更改</span>
      <button class="btn" @click="onClose">关闭</button>
      <button class="btn" :disabled="!isDirty" @click="onApply">应用</button>
      <button class="btn btn-primary" :disabled="!isDirty" @click="onApplyAndClose">应用并关闭</button>
    </div>
  </div>
</template>

<style scoped>
.settings-pane {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-base);
  overflow: hidden;
}

.settings-layout {
  flex: 1;
  display: flex;
  overflow: hidden;
}

.settings-menu {
  width: 160px;
  min-width: 160px;
  background: var(--bg-panel);
  border-right: 1px solid var(--border);
  padding: 8px 0;
  overflow-y: auto;
}

.settings-menu-item {
  display: block;
  width: 100%;
  min-height: var(--control-h-md);
  text-align: left;
  padding: var(--space-1) var(--space-4);
  border: none;
  border-left: 2px solid transparent;
  background: none;
  color: var(--fg-secondary);
  line-height: 1.5;
  cursor: pointer;
  transition:
    background-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}

.settings-menu-item:hover {
  background: var(--bg-hover);
  color: var(--fg);
}

/* 当前分区：主色竖条 + 加粗，与标签页的激活指示同色 */
.settings-menu-item.active {
  background: var(--primary-soft);
  border-left-color: var(--primary);
  color: var(--fg-strong);
}

.settings-content {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-4) var(--space-5);
}

.settings-section {
  max-width: 1080px;
}

/* ---------- 12 栏栅格布局 ---------- */
.settings-grid {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  column-gap: var(--space-4);
  row-gap: 18px;
}

.col-6 {
  grid-column: span 6;
}

.col-12 {
  grid-column: span 12;
}

/* 窄窗口时半栏字段堆叠为整行 */
@media (max-width: 860px) {
  .col-6 {
    grid-column: span 12;
  }
}

/* 字段（.field / .field-label / .field-hint）与输入框（.input / .select）用 controls.css 的共享定义 */

/* 界面字体：下拉框与输入框各占 50% */
.font-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-4);
}

/* ---------- 主题卡片：最少 2 列，最多 4 列 ---------- */
.theme-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3);
}

@media (min-width: 1100px) {
  .theme-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (min-width: 1400px) {
  .theme-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.theme-card {
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--bg-panel);
  padding: var(--space-2);
  color: inherit;
  font-size: inherit;
  cursor: pointer;
  text-align: left;
  transition:
    border-color var(--dur-fast) var(--ease-out),
    box-shadow var(--dur-fast) var(--ease-out);
}

.theme-card:hover {
  border-color: var(--fg-muted);
}

.theme-card.active {
  border-color: var(--primary);
  box-shadow: 0 0 0 2px var(--primary-soft);
}

.theme-card:focus-visible {
  outline-offset: -2px;
}

.theme-preview {
  border-radius: var(--radius-sm);
  overflow: hidden;
  border: 1px solid var(--border-block);
  height: 96px;
  display: flex;
  flex-direction: column;
}

.tp-title {
  font-size: calc(9px * var(--font-scale, 1));
  padding: 2px 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tp-body {
  flex: 1;
  display: flex;
  overflow: hidden;
}

.tp-sidebar {
  width: 38%;
  padding: 3px 0;
  flex-shrink: 0;
}

.tp-item {
  font-size: calc(8px * var(--font-scale, 1));
  padding: 1px 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tp-editor {
  flex: 1;
  padding: 3px 6px;
  overflow: hidden;
}

.tp-line {
  font-size: calc(8px * var(--font-scale, 1));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.7;
}

.theme-meta {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: var(--space-2);
  margin-top: 6px;
}

/* 名称过长时省略，绝不把来源说明挤出卡片 */
.theme-name {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(12px * var(--font-scale, 1));
  font-weight: 600;
  color: var(--fg);
}

.theme-source {
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---------- scheme 预览 ---------- */
.scheme-preview {
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-block);
  font-family: var(--font-editor);
  font-size: calc(12px * var(--font-scale, 1));
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  white-space: nowrap;
  overflow: hidden;
}

/* 预览请求体底色（对应编辑器 .cm-body-line） */
.scheme-body {
  padding: 0 6px;
  border-radius: var(--radius-sm);
}

/* ---------- 字体预览 ---------- */
.font-preview {
  border: 1px solid var(--border-block);
  border-radius: var(--radius-sm);
  background: var(--bg-input-deep);
  padding: var(--space-2) var(--space-3);
}

.font-preview-main {
  font-size: calc(14px * var(--font-scale, 1));
  color: var(--fg);
  margin-bottom: 4px;
}

.font-preview-sub {
  font-size: calc(12px * var(--font-scale, 1));
  color: var(--fg-muted);
}

/* ---------- 快捷键表格 ---------- */
.shortcut-groups {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 14px;
  margin-top: 18px;
}

.shortcut-group-title {
  font-size: calc(12px * var(--font-scale, 1));
  font-weight: 700;
  color: var(--fg-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 6px;
}

.shortcut-table {
  width: 100%;
  border-collapse: collapse;
}

.shortcut-table td {
  padding: var(--space-1) var(--space-2);
  font-size: inherit;
  border-bottom: 1px solid var(--border);
}

.shortcut-label {
  color: var(--fg-secondary);
}

.shortcut-keys {
  text-align: right;
  white-space: nowrap;
}

.shortcut-keys .plus {
  color: var(--fg-muted);
  margin: 0 2px;
}

/* ---------- 关于我们 ---------- */
.about-app {
  border: 1px solid var(--border-block);
  border-radius: var(--radius-md);
  background: var(--bg-panel);
  padding: var(--space-2) var(--space-3);
}

.about-check-btn {
  margin-top: var(--space-2);
}

.about-name {
  font-size: calc(14px * var(--font-scale, 1));
  font-weight: 600;
  color: var(--fg);
}

.about-version {
  font-size: calc(12px * var(--font-scale, 1));
  color: var(--fg-muted);
  margin-top: 2px;
}

.changelog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.changelog-list {
  border: 1px solid var(--border-block);
  border-radius: var(--radius-md);
  background: var(--bg-input-deep);
  max-height: 420px;
  overflow-y: auto;
  padding: var(--space-2) var(--space-3);
}

.changelog-empty {
  font-size: calc(13px * var(--font-scale, 1));
  color: var(--fg-muted);
  margin: 4px 0;
}

.changelog-entry + .changelog-entry {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}

.changelog-entry-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.changelog-tag {
  font-size: inherit;
  font-weight: 700;
  color: var(--primary);
  font-family: var(--font-editor);
}

.changelog-name {
  font-size: calc(13px * var(--font-scale, 1));
  font-weight: 600;
  color: var(--fg);
}

.changelog-date {
  font-size: calc(12px * var(--font-scale, 1));
  color: var(--fg-muted);
  margin-left: auto;
}

.changelog-body {
  margin: 6px 0 0 0;
  font-size: calc(12px * var(--font-scale, 1));
  color: var(--fg-secondary);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
}

/* ---------- 底部按钮 ---------- */
.settings-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
  border-top: 1px solid var(--border);
  background: var(--bg-panel);
  flex-shrink: 0;
}

.dirty-hint {
  margin-right: auto;
  font-size: calc(12px * var(--font-scale, 1));
  color: var(--warning);
}
</style>
