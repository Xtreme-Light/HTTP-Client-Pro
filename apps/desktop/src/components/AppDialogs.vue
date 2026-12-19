<script setup lang="ts">
/**
 * AppDialogs — 应用内对话框的宿主，挂在 App.vue 上（全局只有一个实例）。
 * 业务代码调用 useDialogs 的 showAlert / showConfirm / showPrompt，由这里显示。
 */
import { computed, ref, watch } from 'vue';
import BaseModal from './BaseModal.vue';
import { answerDialog, currentDialog } from '../composables/useDialogs';

const dialog = computed(() => currentDialog.value);

/** 输入框内容：每换一个对话框都回到它的默认值 */
const inputValue = ref('');

watch(dialog, (d) => {
  inputValue.value = d?.defaultValue ?? '';
});

/** 取消 / Esc / 点遮罩：confirm 回答 false，其余回答 null */
function cancel() {
  answerDialog(dialog.value?.kind === 'confirm' ? false : null);
}

/** 确认按钮 / 输入框回车 */
function confirm() {
  const d = dialog.value;
  if (!d) return;
  answerDialog(d.kind === 'prompt' ? inputValue.value : true);
}
</script>

<template>
  <BaseModal
    v-if="dialog"
    :key="dialog.id"
    :open="true"
    :title="dialog.title"
    :size="dialog.kind === 'alert' ? 'narrow' : 'default'"
    @close="cancel"
  >
    <p class="modal-text">{{ dialog.message }}</p>
    <p v-if="dialog.hint" class="field-hint dialog-hint">{{ dialog.hint }}</p>

    <div v-if="dialog.kind === 'prompt'" class="field dialog-input">
      <label class="field-label" for="app-dialog-input">{{ dialog.inputLabel ?? '输入内容' }}</label>
      <input
        id="app-dialog-input"
        v-model="inputValue"
        class="input"
        :placeholder="dialog.placeholder"
        autofocus
        @keyup.enter="confirm"
      >
    </div>

    <template #actions>
      <button
        v-if="dialog.kind !== 'alert'"
        class="btn"
        :autofocus="dialog.danger ? true : undefined"
        @click="cancel"
      >
        {{ dialog.cancelText }}
      </button>
      <button
        :class="['btn', dialog.danger ? 'btn-danger' : 'btn-primary']"
        :autofocus="dialog.danger ? undefined : true"
        @click="confirm"
      >
        {{ dialog.confirmText }}
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.dialog-hint {
  margin-top: var(--space-2);
}

.dialog-input {
  margin-top: var(--space-4);
}
</style>
