<script setup lang="ts">
/** 叠放测试用的第二个对话框：自带触发按钮，盖在 ModalHost 的对话框上面 */
import { ref } from 'vue';
import BaseModal from '../../components/BaseModal.vue';

const emit = defineEmits<{ (e: 'close'): void }>();

const open = ref(false);

function onClose() {
  emit('close');
  open.value = false;
}
</script>

<template>
  <div>
    <button id="open-second" class="opener" @click="open = true">打开第二个对话框</button>
    <BaseModal :open="open" title="上层对话框" @close="onClose">
      <p class="modal-text">盖在另一个对话框上面。</p>
      <template #actions>
        <button id="second-ok" class="btn btn-primary">知道了</button>
      </template>
    </BaseModal>
  </div>
</template>
