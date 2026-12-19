<script setup lang="ts">
/**
 * BaseModal / useModal 的测试宿主。内容形态由 `variant` 切换：
 * - inputs：有输入框与操作按钮，焦点应落在第一个输入框（或 autofocus 的那个）
 * - bare：既没有输入框也没有操作栏，没有任何可聚焦元素，焦点应落在对话框自身
 */
import { ref } from 'vue';
import BaseModal from '../../components/BaseModal.vue';

withDefaults(defineProps<{
  variant?: 'inputs' | 'bare';
  autofocus?: boolean;
  closeOnBackdrop?: boolean;
}>(), { variant: 'inputs', autofocus: false, closeOnBackdrop: true });

const emit = defineEmits<{ (e: 'close'): void }>();

const open = ref(false);
const lastFocused = ref('');

function onClose() {
  lastFocused.value = document.activeElement?.id || document.activeElement?.className || '';
  open.value = false;
}

defineExpose({ open, lastFocused });
</script>

<template>
  <div>
    <button id="open-trigger" class="opener" @click="open = true">打开对话框</button>
    <BaseModal
      :open="open"
      title="测试对话框"
      :close-on-backdrop="closeOnBackdrop"
      @close="onClose"
    >
      <template v-if="variant === 'inputs'">
        <input id="field-first" class="input" />
        <button id="btn-middle" class="btn">中间</button>
        <button id="btn-disabled" class="btn" disabled>不可用</button>
        <!-- autofocus 变体：带 autofocus 的元素优先于「第一个可聚焦元素」 -->
        <textarea id="field-last" class="input" :autofocus="autofocus || undefined"></textarea>
      </template>
      <template v-else>
        <p class="modal-text">只有文字，没有可聚焦元素。</p>
      </template>
      <template v-if="variant === 'inputs'" #actions>
        <button id="btn-ok" class="btn btn-primary">确定</button>
      </template>
    </BaseModal>
  </div>
</template>
