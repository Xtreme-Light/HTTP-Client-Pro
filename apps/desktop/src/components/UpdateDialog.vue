<script setup lang="ts">
/**
 * 更新弹窗 — 展示新版本与更新日志，提供：
 * 取消 / 忽略此版本 / 打开下载页 / 下载并安装。
 */
import { computed, nextTick, onUnmounted, ref } from 'vue';
import {
  downloadAndInstallUpdate,
  onDownloadProgress,
  setIgnoredVersion,
  type UpdateInfo,
} from '../lib/updates';
import BaseModal from './BaseModal.vue';

const props = defineProps<{
  info: UpdateInfo;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'open-page'): void;
}>();

const downloading = ref(false);
const downloaded = ref(0);
const total = ref<number | null>(null);
const error = ref('');

/** 「打开下载页」按钮：下载失败后把焦点交给它（提示里推荐的就是这一步） */
const openPageButton = ref<HTMLButtonElement | null>(null);

let unlisten: (() => void) | null = null;

onUnmounted(() => {
  unlisten?.();
  unlisten = null;
});

const progressPercent = computed(() => {
  if (!total.value || total.value <= 0) return null;
  return Math.min(100, Math.round((downloaded.value / total.value) * 100));
});

const progressText = computed(() => {
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (progressPercent.value !== null && total.value) {
    return `${mb(downloaded.value)} / ${mb(total.value)}（${progressPercent.value}%）`;
  }
  return `${mb(downloaded.value)}…`;
});

/** Esc 与点击遮罩都走这里：下载进行中不允许关闭 */
function onCancel() {
  if (downloading.value) return;
  emit('close');
}

function onIgnore() {
  setIgnoredVersion(props.info.version);
  emit('close');
}

function onOpenPage() {
  emit('open-page');
}

async function onInstall() {
  if (downloading.value) return;
  downloading.value = true;
  error.value = '';
  downloaded.value = 0;
  total.value = null;
  try {
    unlisten?.();
    unlisten = await onDownloadProgress((chunk, t) => {
      downloaded.value += chunk;
      if (t) total.value = t;
    });
    // 成功后 Rust 侧会自动重启应用，此 Promise 正常不会 resolve
    await downloadAndInstallUpdate();
  } catch (e) {
    downloading.value = false;
    error.value = `下载失败：${e instanceof Error ? e.message : String(e)}。可以点「打开下载页」手动下载安装包，或稍后再试。`;
    // 下载期间按钮全部禁用，焦点已经不在任何按钮上；失败后把焦点放到推荐的那一步，回车就能接着操作
    await nextTick();
    openPageButton.value?.focus();
  }
}
</script>

<template>
  <BaseModal
    :open="true"
    :title="`HTTP Client Pro v${info.version} 已发布`"
    size="wide"
    :close-on-backdrop="!downloading"
    @close="onCancel"
  >
    <p class="modal-text">当前版本为 v{{ info.currentVersion }}，是否立即更新？</p>

    <div class="field notes-field">
      <label class="field-label" for="update-notes">更新日志</label>
      <textarea
        id="update-notes"
        class="input mono notes"
        readonly
        :value="info.notes || '（无更新日志）'"
      />
    </div>

    <div v-if="downloading" class="progress-row" role="status" aria-live="polite">
      <div
        class="progress-bar"
        role="progressbar"
        :aria-valuenow="progressPercent ?? undefined"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-label="下载进度"
      >
        <div
          class="progress-fill"
          :class="{ indeterminate: progressPercent === null }"
          :style="{ width: progressPercent !== null ? `${progressPercent}%` : '100%' }"
        />
      </div>
      <span class="progress-text truncate">{{ progressText }}</span>
    </div>
    <p v-if="error" class="field-error error-text" role="alert">{{ error }}</p>

    <template #actions>
      <button class="btn" :disabled="downloading" @click="onCancel">取消</button>
      <button class="btn" :disabled="downloading" @click="onIgnore">忽略此版本</button>
      <button ref="openPageButton" class="btn" :disabled="downloading" @click="onOpenPage">打开下载页</button>
      <button class="btn btn-primary" :disabled="downloading" @click="onInstall">
        {{ downloading ? '下载中…' : '下载并安装' }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.notes-field {
  margin-top: var(--space-4);
}

.notes {
  height: 200px;
  resize: none;
  line-height: 1.6;
}

/* ---- 下载进度 ---- */
.progress-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-top: var(--space-3);
}

.progress-bar {
  flex: 1;
  height: 6px;
  border-radius: var(--radius-full);
  background: var(--bg-input-deep);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--primary);
  border-radius: var(--radius-full);
  transition: width var(--dur-base) var(--ease-out);
}

.progress-fill.indeterminate {
  width: 30% !important;
  animation: slide 1.2s ease-in-out infinite;
}

@keyframes slide {
  0% { margin-left: -30%; }
  100% { margin-left: 100%; }
}

.progress-text {
  flex: none;
  max-width: 50%;
  color: var(--fg-muted);
  font-size: calc(12px * var(--font-scale, 1));
}

.error-text {
  margin-top: var(--space-3);
}
</style>
