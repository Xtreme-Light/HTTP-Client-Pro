<script setup lang="ts">
/**
 * RequestPanel — 「请求集合」面板（取代旧的 History 面板）。
 *
 * 每行是一个请求（同一文件里的同一个 block），发起即出现并显示转圈；
 * 同一请求的反复执行归并到自己名下，右侧详情展示最近一次运行。
 * 选中某行后展开操作栏：执行 / 调试 / 配置；行右上角时钟查看该请求的历史运行。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRequestsStore, type RequestEntry, type RunRecord } from '../stores/requests';
import { setParallelConfirmHandler, useRunCurrent } from '../composables/useRunCurrent';
import { showConfirm, showPrompt } from '../composables/useDialogs';
import { isTauri } from '../lib/updates';
import { buildShareHash } from '../lib/share';
import BaseModal from './BaseModal.vue';

const requestsStore = useRequestsStore();
const { rerun } = useRunCurrent();

/** 分享入口只在浏览器版出现：桌面版没有可分享的部署地址 */
const showShare = !isTauri();

/**
 * 复制这条请求的分享链接：链接里携带着请求块源码（hash 段，不经服务器），
 * 同事打开后直接落地到这条请求。
 * http 部署（非安全上下文）没有剪贴板 API——把链接放进输入框供手动复制。
 */
async function onShare(entry: RequestEntry) {
  try {
    // 分享的是请求块源码 — 挂在最近一次运行的记录上（发起时拍下的快照）
    const source = entry.runs[0]?.source ?? '';
    const hash = await buildShareHash(source, entry.name);
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      requestsStore.setNotice('分享链接已复制到剪贴板，发给同事即可直接定位到这条请求。');
    } else {
      await showPrompt('分享链接（全选复制后发给同事）：', {
        title: '分享请求',
        defaultValue: url,
        inputLabel: '链接',
        confirmText: '完成',
      });
    }
  } catch (e) {
    requestsStore.setNotice(`分享失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

const entries = computed(() => requestsStore.entries);
const selectedId = computed(() => requestsStore.selectedRequestId);

/** 历史下拉展开的请求 ID */
const historyOpenId = ref<string | null>(null);
/** 「修改运行配置」弹窗目标 */
const configTarget = ref<RequestEntry | null>(null);
const cfgName = ref('');
const cfgParallel = ref(false);
/** 调试信息弹窗目标 */
const debugTarget = ref<RequestEntry | null>(null);
/** 并行询问弹窗 */
const parallelMessage = ref<string | null>(null);
let parallelResolve: ((allow: boolean) => void) | null = null;

onMounted(() => {
  setParallelConfirmHandler((p) => {
    parallelMessage.value = p.message;
    parallelResolve = p.resolve;
  });
});

onUnmounted(() => {
  setParallelConfirmHandler(null);
  parallelResolve?.(false);
  parallelResolve = null;
});

function answerParallel(allow: boolean) {
  parallelMessage.value = null;
  const resolve = parallelResolve;
  parallelResolve = null;
  resolve?.(allow);
}

function statusClass(s: number): string {
  if (s >= 200 && s < 300) return 'chip-safe';
  if (s >= 300 && s < 400) return 'chip-write';
  if (s >= 400 && s < 500) return 'chip-warn';
  return 'chip-danger';
}

/** 一次运行里响应脚本（`> {% … %}`）的 `client.test` 结果 — 没有测试时为 null */
function testSummary(run: RunRecord | undefined): { passed: number; failed: number } | null {
  const tests = run?.response?.script?.tests;
  if (!tests || tests.length === 0) return null;
  const failed = tests.filter((t) => !t.passed).length;
  return { passed: tests.length - failed, failed };
}

/** requestId → 最近一次运行的测试结果（没有测试的请求不在表里） */
const testSummaries = computed(() => {
  const out = new Map<string, { passed: number; failed: number }>();
  for (const entry of entries.value) {
    const summary = testSummary(entry.runs[0]);
    if (summary) out.set(entry.requestId, summary);
  }
  return out;
});

function testTitle(summary: { passed: number; failed: number }): string {
  return `响应脚本测试：${summary.passed} 个通过，${summary.failed} 个失败`;
}

function methodClass(m: string): string {
  if (['GET', 'HEAD', 'OPTIONS'].includes(m)) return 'chip-safe';
  if (['POST', 'PUT', 'PATCH'].includes(m)) return 'chip-write';
  if (['DELETE', 'CONNECT', 'TRACE'].includes(m)) return 'chip-danger';
  return 'chip-neutral';
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
}

function displayName(entry: RequestEntry): string {
  return entry.name ?? entry.target ?? '(未命名请求)';
}

function onSelect(entry: RequestEntry) {
  requestsStore.select(entry.requestId);
  historyOpenId.value = null;
}

/** 行本身是可聚焦的 div：Enter / 空格 等同点击 */
function onRowKeydown(e: KeyboardEvent, entry: RequestEntry) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onSelect(entry);
  }
}

function onRerun(entry: RequestEntry) {
  void rerun(entry.requestId);
}

function toggleHistory(entry: RequestEntry) {
  historyOpenId.value = historyOpenId.value === entry.requestId ? null : entry.requestId;
}

/** 查看某次运行 — runId 为 null 表示回到最近一次 */
function onViewRun(entry: RequestEntry, run: RunRecord | null) {
  requestsStore.viewRun(entry.requestId, run ? run.runId : null);
  historyOpenId.value = null;
}

function onHistoryRowKeydown(e: KeyboardEvent, entry: RequestEntry, run: RunRecord) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onViewRun(entry, run);
  }
}

function openConfig(entry: RequestEntry) {
  configTarget.value = entry;
  cfgName.value = entry.name ?? '';
  cfgParallel.value = entry.allowParallel;
  historyOpenId.value = null;
}

function saveConfig() {
  const entry = configTarget.value;
  if (!entry) return;
  requestsStore.updateConfig(entry.requestId, {
    name: cfgName.value,
    allowParallel: cfgParallel.value,
  });
  configTarget.value = null;
}

async function onClear() {
  const confirmed = await showConfirm('将清空全部请求记录和它们的历史运行，右侧的响应内容也会一并清空。', {
    title: '清空请求记录',
    confirmText: '清空',
    danger: true,
  });
  if (confirmed) requestsStore.clear();
}
</script>

<template>
  <div class="request-panel">
    <div class="panel-header">
      <h3 class="panel-title">请求集合</h3>
      <button v-if="entries.length" class="btn btn-ghost btn-sm clear-btn" @click="onClear">清空</button>
    </div>

    <div v-if="requestsStore.notice" class="notice" role="alert">
      <span>{{ requestsStore.notice }}</span>
      <button class="icon-btn notice-close" title="关闭提示" aria-label="关闭提示" @click="requestsStore.setNotice(null)">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <line x1="3" y1="3" x2="9" y2="9" />
          <line x1="9" y1="3" x2="3" y2="9" />
        </svg>
      </button>
    </div>

    <div v-if="entries.length === 0" class="empty-state">
      <span>尚无请求 — 在编辑器中点击 <strong>▶</strong> 或按快捷键执行请求。</span>
    </div>

    <div v-else class="request-list">
      <div
        v-for="entry in entries"
        :key="entry.requestId"
        :class="['request-item', { selected: selectedId === entry.requestId }]"
      >
        <div
          class="item-main"
          role="button"
          tabindex="0"
          :aria-current="selectedId === entry.requestId ? 'true' : undefined"
          :title="entry.target"
          @click="onSelect(entry)"
          @keydown="onRowKeydown($event, entry)"
        >
          <span v-if="entry.runs[0]?.status === 'running'" class="spinner spinner-sm" />
          <span
            v-else-if="entry.runs[0]?.status === 'done' && entry.runs[0].httpStatus != null"
            :class="['chip', statusClass(entry.runs[0].httpStatus)]"
          >{{ entry.runs[0].httpStatus }}</span>
          <span v-else class="chip chip-danger">✕</span>

          <span :class="['chip', methodClass(entry.method)]">{{ entry.method }}</span>

          <!-- 响应脚本里的 client.test 结果：全部通过显示 ✓，有失败显示 ✕ -->
          <span
            v-if="testSummaries.get(entry.requestId)"
            :class="['test-chip', { failed: testSummaries.get(entry.requestId)!.failed > 0 }]"
            :title="testTitle(testSummaries.get(entry.requestId)!)"
          >
            <template v-if="testSummaries.get(entry.requestId)!.failed > 0">✕ {{ testSummaries.get(entry.requestId)!.failed }}</template>
            <template v-else>✓ {{ testSummaries.get(entry.requestId)!.passed }}</template>
          </span>

          <span class="item-text">
            <span class="item-name truncate">{{ displayName(entry) }}</span>
            <span class="item-target truncate">{{ entry.target }}</span>
          </span>

          <span v-if="entry.allowParallel" class="parallel-flag" title="已允许并行请求">&#8646;</span>

          <button
            class="icon-btn"
            title="查看该请求的历史"
            :aria-label="`查看「${displayName(entry)}」的历史`"
            @click.stop="toggleHistory(entry)"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <circle cx="8" cy="8" r="6" />
              <path d="M8 4.6V8l2.4 1.4" stroke-linecap="round" />
            </svg>
          </button>
        </div>

        <!-- 历史运行下拉 -->
        <div v-if="historyOpenId === entry.requestId" class="history-pop">
          <div class="history-pop-title">
            <span>执行历史（{{ entry.runs.length }}）</span>
            <button class="link-btn" @click="onViewRun(entry, null)">回到最近一次</button>
          </div>
          <div
            v-for="run in entry.runs"
            :key="run.runId"
            class="history-row"
            :class="{ pinned: requestsStore.selectedRunId === run.runId }"
            role="button"
            tabindex="0"
            @click="onViewRun(entry, run)"
            @keydown="onHistoryRowKeydown($event, entry, run)"
          >
            <span v-if="run.status === 'running'" class="spinner spinner-sm" />
            <span
              v-else-if="run.status === 'done' && run.httpStatus != null"
              :class="['chip', statusClass(run.httpStatus)]"
            >{{ run.httpStatus }}</span>
            <span v-else class="chip chip-danger">✕</span>
            <span class="history-time">{{ formatTime(run.ts) }}</span>
            <span v-if="run.status === 'done'" class="history-elapsed">{{ run.elapsedMs }}ms</span>
            <span v-else-if="run.status === 'error'" class="history-elapsed err">失败</span>
            <span v-else class="history-elapsed">执行中</span>
          </div>
        </div>

        <!-- 选中后展开的操作栏 -->
        <div v-if="selectedId === entry.requestId" class="action-bar">
          <button class="icon-btn filled" title="执行该请求" aria-label="执行该请求" @click.stop="onRerun(entry)">
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5.5 3 12.5 8l-7 5z" /></svg>
          </button>
          <button
            v-if="showShare"
            class="icon-btn bordered"
            title="复制分享链接（打开后直接定位到这条请求）"
            aria-label="复制分享链接"
            @click.stop="onShare(entry)"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
              <path d="M6.6 9.4a2.8 2.8 0 0 1 0-4l1.9-1.9a2.8 2.8 0 0 1 4 4l-1.2 1.2" />
              <path d="M9.4 6.6a2.8 2.8 0 0 1 0 4l-1.9 1.9a2.8 2.8 0 0 1-4-4l1.2-1.2" />
            </svg>
          </button>
          <button class="icon-btn bordered" title="查看请求信息" aria-label="查看请求信息" @click.stop="debugTarget = entry; historyOpenId = null">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true">
              <rect x="5.4" y="4.4" width="5.2" height="8.2" rx="2.6" />
              <path d="M5.4 7H2.6M5.4 10H2.6M10.6 7h2.8M10.6 10h2.8M6.6 4.4 5.2 2.4M9.4 4.4l1.4-2" />
            </svg>
          </button>
          <button class="icon-btn bordered" title="修改运行配置" aria-label="修改运行配置" @click.stop="openConfig(entry)">
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <circle cx="8" cy="3" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="8" cy="13" r="1.4" />
            </svg>
          </button>
        </div>
      </div>
    </div>

    <!-- 修改运行配置 -->
    <BaseModal :open="configTarget !== null" title="修改运行配置" @close="configTarget = null">
      <div class="field">
        <label class="field-label" for="cfg-name">名称</label>
        <input
          id="cfg-name"
          v-model="cfgName"
          class="input"
          type="text"
          placeholder="默认取 ### 后的请求名"
        >
        <label class="check-row">
          <input v-model="cfgParallel" type="checkbox">
          <span>允许并行请求</span>
        </label>
        <p class="field-hint">未勾选时，若该请求仍在执行中，再次执行会先询问是否并行发送。</p>
      </div>
      <template #actions>
        <button class="btn" @click="configTarget = null">取消</button>
        <button class="btn btn-primary" @click="saveConfig">保存</button>
      </template>
    </BaseModal>

    <!-- 请求信息（调试） -->
    <BaseModal :open="debugTarget !== null" title="请求信息" size="wide" @close="debugTarget = null">
      <template v-if="debugTarget">
        <table class="info-table">
          <tbody>
            <tr><th>名称</th><td>{{ displayName(debugTarget) }}</td></tr>
            <tr><th>方法</th><td>{{ debugTarget.method }}</td></tr>
            <tr><th>目标</th><td class="mono">{{ debugTarget.target }}</td></tr>
            <tr><th>文件</th><td class="mono">{{ debugTarget.filePath ?? '（未保存）' }}</td></tr>
            <tr><th>允许并行请求</th><td>{{ debugTarget.allowParallel ? '是' : '否' }}</td></tr>
            <tr><th>执行次数</th><td>{{ debugTarget.runs.length }}</td></tr>
            <tr v-if="debugTarget.runs[0]">
              <th>最近一次</th>
              <td>
                {{ formatTime(debugTarget.runs[0].ts) }}
                <template v-if="debugTarget.runs[0].status === 'done'">
                  · {{ debugTarget.runs[0].httpStatus }} · {{ debugTarget.runs[0].elapsedMs }}ms
                </template>
                <template v-else-if="debugTarget.runs[0].status === 'running'">· 执行中</template>
                <template v-else>· 失败</template>
              </td>
            </tr>
            <tr v-if="debugTarget.runs[0]?.error">
              <th>错误</th><td class="err">{{ debugTarget.runs[0].error }}</td>
            </tr>
          </tbody>
        </table>

        <div class="field source-field">
          <div class="field-label">请求源码</div>
          <pre class="source-view">{{ debugTarget.runs[0]?.source || '（无）' }}</pre>
        </div>
      </template>
      <template #actions>
        <button class="btn" @click="debugTarget = null">关闭</button>
      </template>
    </BaseModal>

    <!-- 并行询问 -->
    <BaseModal
      :open="parallelMessage !== null"
      title="并行请求"
      size="narrow"
      @close="answerParallel(false)"
    >
      <p v-if="parallelMessage" class="modal-text">{{ parallelMessage }}</p>
      <template #actions>
        <button class="btn" @click="answerParallel(false)">取消</button>
        <button class="btn btn-primary" @click="answerParallel(true)">并行发送</button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.request-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-base);
  overflow: hidden;
}

.clear-btn {
  color: var(--fg-muted);
}

.clear-btn:hover:not(:disabled) {
  background: var(--danger-bg);
  color: var(--danger);
}

/* ---- 提示条 ---- */
.notice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
  padding: var(--space-1) var(--space-2);
  background: var(--danger-bg);
  color: var(--danger);
  font-size: calc(11px * var(--font-scale, 1));
  border-bottom: 1px solid var(--border);
}

.notice span:first-child {
  flex: 1;
  word-break: break-word;
}

.request-list {
  flex: 1;
  overflow: auto;
  padding: var(--space-1);
}

.request-item {
  border-radius: var(--radius-md);
  border-bottom: 1px solid var(--bg-chrome);
}

.request-item:hover {
  background: var(--bg-hover);
}

/* 选中：主色浅底 + 左侧主色竖条（与标签页的激活指示同色） */
.request-item.selected {
  background: var(--primary-soft);
  border-left: 2px solid var(--primary);
}

.item-main {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-1) var(--space-2);
}

.item-main:focus-visible,
.history-row:focus-visible {
  outline-offset: -2px;
}

.item-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.item-name {
  font-size: calc(12px * var(--font-scale, 1));
  font-weight: 600;
  color: var(--fg);
}

.item-target {
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-muted);
}

.parallel-flag {
  color: var(--fg-muted);
  line-height: 1;
}

/* 测试结果：只着色、不带底色，与状态码徽标区分 */
.test-chip {
  flex: none;
  font-size: calc(10px * var(--font-scale, 1));
  font-weight: 700;
  color: var(--chip-safe-fg);
}

.test-chip.failed {
  color: var(--chip-danger-fg);
}

/* ---- 操作栏 ---- */
.action-bar {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
}

/* ---- 历史下拉 ---- */
.history-pop {
  margin: 0 var(--space-2) var(--space-1);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-panel);
  max-height: 200px;
  overflow: auto;
}

.history-pop-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-muted);
  border-bottom: 1px solid var(--border);
}

.history-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-1) var(--space-2);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-out);
}

.history-row:hover {
  background: var(--bg-hover);
}

.history-row.pinned {
  background: var(--primary-soft);
}

.history-time {
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-secondary);
}

.history-elapsed {
  margin-left: auto;
  font-size: calc(11px * var(--font-scale, 1));
  color: var(--fg-muted);
}

.history-elapsed.err {
  color: var(--danger);
}

/* ---- 调试信息 ---- */
.info-table {
  width: 100%;
  border-collapse: collapse;
  font-size: calc(12px * var(--font-scale, 1));
}

.info-table th {
  text-align: left;
  vertical-align: top;
  width: 110px;
  padding: var(--space-1) var(--space-2) var(--space-1) 0;
  color: var(--fg-muted);
  font-weight: 600;
  white-space: nowrap;
}

.info-table td {
  padding: var(--space-1) 0;
  color: var(--fg);
  word-break: break-all;
}

.info-table td.mono {
  font-family: var(--font-editor);
}

.info-table td.err {
  color: var(--danger);
}

.source-field {
  margin-top: var(--space-3);
}

.source-view {
  margin: 0;
  padding: var(--space-2);
  background: var(--bg-input-deep);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  max-height: 200px;
  overflow: auto;
  font-family: var(--font-editor);
  font-size: calc(12px * var(--font-scale, 1));
  color: var(--fg);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
