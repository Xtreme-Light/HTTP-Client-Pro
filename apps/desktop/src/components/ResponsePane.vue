<script setup lang="ts">
/**
 * ResponsePane — 展示选中请求的最近一次（或钉住的历史）运行结果。
 * 执行中显示转圈，失败显示错误，成功显示 Console / Request 两个页签。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRequestsStore } from '../stores/requests';
import { useSettingsStore } from '../stores/settings';
import { eventMatchesBinding, formatActionBinding, getKeymapScheme } from '../lib/keymaps';
import { formatConsole } from '../lib/console-format';

const requestsStore = useRequestsStore();
const settings = useSettingsStore();

// 运行快捷键拆分（每个按键渲染为 <kbd>）— 随快捷键方案变化
const runShortcutParts = computed(() =>
  formatActionBinding(settings.keymapScheme, 'runRequest').split('+'),
);

type Tab = 'console' | 'request';
const activeTab = ref<Tab>('console');

const entry = computed(() => requestsStore.selectedEntry);
const run = computed(() => requestsStore.selectedRun);

// 切换选中的请求 / 运行记录时，默认回到 console 页签
watch(
  () => [requestsStore.selectedRequestId, requestsStore.selectedRunId],
  () => { activeTab.value = 'console'; },
);

function statusClass(s: number): string {
  if (s >= 200 && s < 300) return 'chip-safe';
  if (s >= 300 && s < 400) return 'chip-write';
  if (s >= 400 && s < 500) return 'chip-warn';
  return 'chip-danger';
}

/* ================= Console / Request 页签 ================= */

/** Tab 键的落点跟着键盘焦点走，其次是当前页签 */
const focusedTab = ref<Tab | null>(null);

function tabStop(): Tab {
  return focusedTab.value ?? activeTab.value;
}

function selectTab(tab: Tab) {
  activeTab.value = tab;
}

/** 页签上的键盘操作：← → 切换，Home / End 跳到首尾；切换后焦点跟着走 */
function onTabKeydown(e: KeyboardEvent, tab: Tab) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const target =
    e.key === 'Home' ? 'console' : e.key === 'End' ? 'request' : tab === 'console' ? 'request' : 'console';
  activeTab.value = target;
  focusedTab.value = target;
  void nextTick(() => {
    tabsEl.value?.querySelector<HTMLElement>(`[data-tab="${target}"]`)?.focus();
  });
}

const tabsEl = ref<HTMLElement>();


// console 文本：JetBrains 风格（请求行 + 状态行 + 完整响应头 + body/落盘 + 摘要）
const consoleText = computed(() => {
  const r = run.value;
  if (!r) return '';
  return formatConsole({
    method: r.method,
    target: r.target,
    response: r.response,
  });
});

// request 文本：该次运行发起时的请求源码快照
const requestText = computed(() => run.value?.source ?? '');

/** 正在查看钉住的历史运行（而非最近一次） */
const viewingHistory = computed(
  () => !!run.value && !!entry.value && run.value.runId !== entry.value.runs[0]?.runId,
);

function backToLatest() {
  if (!entry.value) return;
  requestsStore.viewRun(entry.value.requestId, null);
}

/* ================= Console / Request 页签内查找 ================= */

const searchOpen = ref(false);
const searchQuery = ref('');
const currentMatch = ref(0);
const searchInputEl = ref<HTMLInputElement>();
const consoleViewerEl = ref<HTMLElement>();
const requestViewerEl = ref<HTMLElement>();

/** 查找作用于当前激活页签的文本 */
const activeText = computed(() =>
  activeTab.value === 'console' ? consoleText.value : requestText.value,
);

/** 当前激活页签的 <pre> 元素（滚动定位用） */
function activeViewerEl(): HTMLElement | undefined {
  return activeTab.value === 'console' ? consoleViewerEl.value : requestViewerEl.value;
}

/** 大小写不敏感的全部匹配位置（空文本） */
const matchPositions = computed<number[]>(() => {
  const q = searchQuery.value;
  if (!q) return [];
  const text = activeText.value.toLowerCase();
  const lq = q.toLowerCase();
  const out: number[] = [];
  let i = text.indexOf(lq);
  while (i !== -1) {
    out.push(i);
    i = text.indexOf(lq, i + lq.length);
  }
  return out;
});

interface TextSeg { text: string; cls: string }

/** 按匹配位置切分文本 — 命中部分渲染高亮 <span>，其余原样输出 */
const segments = computed<TextSeg[]>(() => {
  const text = activeText.value;
  const q = searchQuery.value;
  const ms = matchPositions.value;
  const out: TextSeg[] = [];
  let last = 0;
  if (q) {
    for (let m = 0; m < ms.length; m++) {
      const start = ms[m];
      if (start > last) out.push({ text: text.slice(last, start), cls: '' });
      out.push({
        text: text.slice(start, start + q.length),
        cls: m === currentMatch.value ? 'search-hit current' : 'search-hit',
      });
      last = start + q.length;
    }
  }
  if (last < text.length) out.push({ text: text.slice(last), cls: '' });
  return out;
});

// 匹配数变化（改词 / 切页签 / 新结果）时收敛当前索引
watch(() => matchPositions.value.length, (n) => {
  if (currentMatch.value >= n) currentMatch.value = Math.max(0, n - 1);
});

// 当前匹配变化 → 滚动到可视区域
watch([currentMatch, searchQuery, activeTab], () => {
  if (!searchOpen.value) return;
  void nextTick(() => {
    activeViewerEl()
      ?.querySelector('.search-hit.current')
      ?.scrollIntoView({ block: 'center', inline: 'nearest' });
  });
});

function openSearch() {
  searchOpen.value = true;
  // 与浏览器行为一致：已有单行选中文本时预填为查找词
  if (!searchQuery.value) {
    const sel = window.getSelection()?.toString() ?? '';
    if (sel && !sel.includes('\n') && sel.length <= 100) searchQuery.value = sel;
  }
  void nextTick(() => {
    searchInputEl.value?.focus();
    searchInputEl.value?.select();
  });
}

function closeSearch() {
  searchOpen.value = false;
  searchQuery.value = '';
  currentMatch.value = 0;
}

function stepMatch(dir: 1 | -1) {
  const n = matchPositions.value.length;
  if (!n) return;
  currentMatch.value = (currentMatch.value + dir + n) % n;
}

function onFindBarKeydown(e: KeyboardEvent) {
  const bindings = getKeymapScheme(settings.keymapScheme).bindings;
  if (eventMatchesBinding(e, bindings.find)) {
    e.preventDefault();
    searchInputEl.value?.select();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    stepMatch(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeSearch();
  }
}

function onShortcutResponseFind() {
  openSearch();
}

onMounted(() => {
  window.addEventListener('shortcut:response-find', onShortcutResponseFind);
});

onUnmounted(() => {
  window.removeEventListener('shortcut:response-find', onShortcutResponseFind);
});
</script>

<template>
  <div class="response-pane">
    <!-- 执行中 -->
    <div v-if="run && run.status === 'running'" class="state loading">
      <span class="spinner" role="status" aria-label="请求执行中" /> 请求执行中…
    </div>

    <!-- 失败 -->
    <div v-else-if="run && run.status === 'error'" class="state error">
      <div v-if="viewingHistory" class="history-bar">
        <span>正在查看历史运行</span>
        <button class="link-btn" @click="backToLatest">回到最近一次</button>
      </div>
      <strong>错误</strong>
      <pre>{{ run.error }}</pre>
    </div>

    <!-- 成功 -->
    <div v-else-if="run" class="response-content">
      <!-- 页签内查找（焦点在本面板时按查找快捷键唤出） -->
      <div v-if="searchOpen" class="find-bar" @keydown="onFindBarKeydown">
        <input
          ref="searchInputEl"
          v-model="searchQuery"
          class="input input-sm find-input"
          type="text"
          placeholder="查找"
          aria-label="在当前页签内查找"
        >
        <span class="find-count" aria-live="polite">
          {{ matchPositions.length ? currentMatch + 1 : 0 }}/{{ matchPositions.length }}
        </span>
        <button
          class="icon-btn"
          title="上一个（Shift+Enter）"
          aria-label="上一个匹配"
          :disabled="matchPositions.length === 0"
          @click="stepMatch(-1)"
        >↑</button>
        <button
          class="icon-btn"
          title="下一个（Enter）"
          aria-label="下一个匹配"
          :disabled="matchPositions.length === 0"
          @click="stepMatch(1)"
        >↓</button>
        <button class="icon-btn find-close" title="关闭（Esc）" aria-label="关闭查找" @click="closeSearch">×</button>
      </div>

      <div v-if="viewingHistory" class="history-bar">
        <span>正在查看历史运行（{{ new Date(run.ts).toLocaleTimeString('zh-CN', { hour12: false }) }}）</span>
        <button class="link-btn" @click="backToLatest">回到最近一次</button>
      </div>

      <!-- Meta bar -->
      <div class="response-meta">
        <span
          v-if="run.httpStatus != null"
          :class="['chip', 'chip-lg', statusClass(run.httpStatus)]"
        >{{ run.httpStatus }}</span>
        <span class="elapsed">{{ run.elapsedMs }}ms</span>
        <span class="url truncate" :title="run.target">{{ run.target }}</span>
      </div>

      <!-- Tabs -->
      <div ref="tabsEl" class="tabs" role="tablist" aria-label="响应视图">
        <button
          :class="['tab', { active: activeTab === 'console' }]"
          role="tab"
          data-tab="console"
          :aria-selected="activeTab === 'console' ? 'true' : 'false'"
          :tabindex="tabStop() === 'console' ? 0 : -1"
          @focus="focusedTab = 'console'"
          @click="selectTab('console')"
          @keydown="onTabKeydown($event, 'console')"
        >
          Console
        </button>
        <button
          :class="['tab', { active: activeTab === 'request' }]"
          role="tab"
          data-tab="request"
          :aria-selected="activeTab === 'request' ? 'true' : 'false'"
          :tabindex="tabStop() === 'request' ? 0 : -1"
          @focus="focusedTab = 'request'"
          @click="selectTab('request')"
          @keydown="onTabKeydown($event, 'request')"
        >
          Request
        </button>
      </div>

      <!-- Console tab -->
      <div v-show="activeTab === 'console'" class="tab-content" role="tabpanel" aria-label="Console">
        <pre ref="consoleViewerEl" class="console-viewer no-focus-ring" tabindex="-1"><template v-for="(seg, i) in segments" :key="i"><span v-if="seg.cls" :class="seg.cls">{{ seg.text }}</span><template v-else>{{ seg.text }}</template></template></pre>
      </div>

      <!-- Request tab -->
      <div v-show="activeTab === 'request'" class="tab-content" role="tabpanel" aria-label="Request">
        <pre ref="requestViewerEl" class="request-viewer no-focus-ring" tabindex="-1"><template v-for="(seg, i) in segments" :key="i"><span v-if="seg.cls" :class="seg.cls">{{ seg.text }}</span><template v-else>{{ seg.text }}</template></template></pre>
      </div>
    </div>

    <!-- 空闲 -->
    <div v-else class="state idle">
      <div class="idle-content">
        <p>
          按
          <template v-for="(p, i) in runShortcutParts" :key="i">
            <kbd>{{ p }}</kbd><span v-if="i < runShortcutParts.length - 1">+</span>
          </template>
          或点击编辑器中的 <strong>▶</strong> 执行请求。
        </p>
        <p>或在<strong>请求集合</strong>面板中选择一个请求，查看它的响应。</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.response-pane {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-base);
  overflow: hidden;
}

/* ---- 状态视图：执行中 / 失败 / 空闲 ---- */
.state {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-5);
  color: var(--fg-muted);
  line-height: 1.7;
}

.state.idle {
  justify-content: center;
  text-align: center;
  flex-direction: column;
  flex: 1;
}

.state.error {
  flex-direction: column;
  align-items: flex-start;
  color: var(--danger);
  flex: 1;
  overflow: auto;
}

.state.error pre {
  margin: var(--space-1) 0;
  color: var(--fg-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

.idle-content p {
  font-size: calc(13px * var(--font-scale, 1));
}

.history-bar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  box-sizing: border-box;
  flex: none;
  padding: var(--space-1) var(--space-3);
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-muted);
}

.history-bar span {
  flex: 1;
}

.response-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.response-meta {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex: none;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border);
}

.elapsed {
  flex: none;
  font-size: calc(12px * var(--font-scale, 1));
  color: var(--fg-muted);
}

.url {
  font-family: var(--font-editor);
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-muted);
  flex: 1;
}

.tabs {
  display: flex;
  flex: none;
  border-bottom: 1px solid var(--border);
  background: var(--bg-panel);
}

.tab-content {
  flex: 1;
  overflow: auto;
  padding: var(--space-2);
}

.console-viewer,
.request-viewer {
  background: var(--bg-input-deep);
  border: 1px solid var(--border-block);
  border-radius: var(--radius-md);
  padding: var(--space-2);
  overflow: auto;
  margin: 0;
  min-height: 100%;
  box-sizing: border-box;
  font-size: calc(12px * var(--font-scale, 1));
  /* 跟随界面字体设置（--font-ui），与请求集合等面板保持一致 */
  font-family: var(--font-ui);
  white-space: pre-wrap;
}

/* 页签内查找栏 */
.find-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  padding: var(--space-1) var(--space-2);
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
}

.find-input {
  width: 220px;
}

.find-count {
  min-width: 52px;
  text-align: center;
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-muted);
  font-variant-numeric: tabular-nums;
}

.find-close {
  font-size: calc(14px * var(--font-scale, 1));
}

/* 命中高亮：普通命中 / 当前命中的底色来自主题令牌，当前命中再加一圈警示色描边 */
.search-hit {
  background: var(--search-hit);
  border-radius: 2px;
}

.search-hit.current {
  background: var(--search-hit-current);
  outline: 1px solid var(--warning);
}
</style>
