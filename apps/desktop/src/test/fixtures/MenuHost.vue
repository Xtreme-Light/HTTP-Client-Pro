<script setup lang="ts">
/**
 * useContextMenu 的测试宿主 — 测试里通过 defineExpose 的方法驱动菜单，
 * 元素上的 data-x / data-y / data-w / data-h 是替身布局尺寸（happy-dom 没有布局引擎）。
 */
import { useContextMenu } from '../../composables/useContextMenu';

const emit = defineEmits<{ (e: 'closed'): void }>();

const { isOpen, data, menuEl, menuBind, open, close } = useContextMenu<{ id: number }>({
  onClose: () => emit('closed'),
});

let seq = 0;

function openAt(x: number, y: number, focus = false) {
  return open({ kind: 'point', x, y }, { id: ++seq }, { focus });
}

function toggleBelow(el: HTMLElement) {
  if (isOpen.value) {
    close();
    return;
  }
  return open({ kind: 'below', el, align: 'end' }, { id: ++seq });
}

defineExpose({ open, close, isOpen, data });
</script>

<template>
  <div>
    <button id="open-trigger" class="opener" data-x="0" data-y="0" data-w="60" data-h="24">打开菜单的触发元素</button>
    <button
      id="trigger"
      class="trigger"
      data-x="500"
      data-y="0"
      data-w="36"
      data-h="36"
      @click="toggleBelow($event.currentTarget as HTMLElement)"
    >下拉</button>
    <div
      v-if="isOpen"
      ref="menuEl"
      class="menu"
      data-w="190"
      data-h="230"
      v-bind="menuBind"
      :data-id="data?.id"
    >
      <button class="menu-item" disabled>不可用</button>
      <button id="item-first" class="menu-item">第一项</button>
      <button id="item-last" class="menu-item">第二项</button>
    </div>
  </div>
</template>
