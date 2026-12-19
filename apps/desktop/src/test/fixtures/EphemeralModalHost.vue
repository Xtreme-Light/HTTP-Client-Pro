<script setup lang="ts">
/**
 * BaseModal / useModal 的测试宿主：回答完就把整个 BaseModal 用 v-if 移除
 * （AppDialogs 就是这么做的）。这里 open 从头到尾都是 true，等不到它变成 false。
 */
import { ref } from 'vue';
import BaseModal from '../../components/BaseModal.vue';

const show = ref(false);

function finish() {
  show.value = false;
}

defineExpose({ show });
</script>

<template>
  <div>
    <button id="open-trigger" class="opener" @click="show = true">打开对话框</button>
    <BaseModal v-if="show" :open="true" title="一次性对话框" @close="finish">
      <input id="field-first" class="input" />
      <template #actions>
        <button id="btn-ok" class="btn btn-primary" @click="finish">确定</button>
      </template>
    </BaseModal>
  </div>
</template>
