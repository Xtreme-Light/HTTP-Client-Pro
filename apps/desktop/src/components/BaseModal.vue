<script setup lang="ts">
/**
 * BaseModal — 应用内所有模态对话框的共用外壳：遮罩、标题、内容区、操作栏。
 * Esc 关闭、焦点移入 / 归还 / 圈定、点击遮罩关闭都由 useModal 与这里统一处理，
 * 业务组件只负责内容与 `@close`。
 */
import { computed, toRef } from 'vue';
import { useModal } from '../composables/useModal';

const props = withDefaults(defineProps<{
  /** 是否显示（受控）：关闭一律通过 `@close` 交回调用方 */
  open: boolean;
  /** 对话框标题（同时作为无障碍名称） */
  title: string;
  /** 宽度档位 */
  size?: 'default' | 'narrow' | 'wide';
  /** 点击遮罩是否关闭。有进行中任务（下载等）的对话框建议关闭，由按钮决定能否取消 */
  closeOnBackdrop?: boolean;
}>(), { size: 'default', closeOnBackdrop: true });

const emit = defineEmits<{ (e: 'close'): void }>();

const { dialogRef, dialogProps, dialogTitleId } = useModal(toRef(props, 'open'), {
  onClose: () => emit('close'),
});

const sizeClass = computed(() => (props.size === 'default' ? undefined : `modal-${props.size}`));

/* 遮罩点击：按下与松开都落在遮罩上才算。从对话框内拖出去松开（比如选完文字）不算 */
let backdropPressed = false;

function onBackdropDown() {
  backdropPressed = true;
}

function onBackdropUp() {
  const pressed = backdropPressed;
  backdropPressed = false;
  if (pressed && props.closeOnBackdrop) emit('close');
}
</script>

<template>
  <div
    v-if="open"
    class="modal-overlay"
    @mousedown.self="onBackdropDown"
    @mouseup.self="onBackdropUp"
  >
    <div ref="dialogRef" v-bind="dialogProps" class="modal" :class="sizeClass">
      <h3 :id="dialogTitleId" class="modal-title">{{ title }}</h3>
      <div class="modal-body">
        <slot />
      </div>
      <div v-if="$slots.actions" class="modal-actions">
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>
