<script lang="ts">
// 模块级计数器：每挂一次宿主都往下数（<script setup> 里的顶层变量是每个实例各一份，放那儿数不动）
let mountSeq = 0;
</script>

<script setup lang="ts">
/** auditButtons 自检用的宿主：variant 决定里面有哪些「问题按钮」 */
import { ref } from 'vue';

const props = withDefaults(
  defineProps<{ variant?: 'ok' | 'inert' | 'noisy' | 'broken' | 'tabs' | 'overlay' | 'covered' }>(),
  { variant: 'ok' },
);

const count = ref(0);
const show = ref(false);
const activeTab = ref('a');
const menuOpen = ref(false);
// covered：一挂上对话框就开着，遮住后面的按钮
const dialogOpen = ref(props.variant === 'covered');

// broken 变体在模板里引用一个不存在的方法（$options.missingHandler2）：运行时它什么都不做，
// 审计器应该把这种「绑了却不生效」的按钮报出来

// 每挂一次都不一样的样式类名，和 CodeMirror 按全局计数器生成的类名（ͼp、ͼq…）一个形状。
// 快照要是原样带着它，「点击后的界面」和「按 Esc 关掉后的参照」就永远不相等，
// 「只把弹层关掉不算效果」这条规则会悄悄失效——真实出过这个问题。
const generatedClass = `ͼ${(mountSeq++).toString(36)}`;
</script>

<template>
  <div>
    <output data-count>{{ count }}</output>
    <span :class="generatedClass">占位</span>
    <button id="inc" class="btn" @click="count++">加一</button>
    <button id="ping" class="btn" @click="$emit('ping')">发事件</button>
    <button id="toggle" class="btn" @click="show = !show">开面板</button>
    <div v-if="show">
      <button id="inner" class="btn" @click="count += 10">里面加十</button>
    </div>
    <button v-if="variant === 'inert'" id="inert" class="btn" @click="() => {}">没反应</button>
    <button v-if="variant === 'noisy'" id="noisy" class="btn" @click="console.error('boom')">报错</button>
    <button v-if="variant === 'broken'" id="broken" class="btn" @click="$options.missingHandler2">坏了</button>

    <!-- 菜单：一个条目只关菜单（等于没做事），一个条目真的做事 -->
    <template v-if="variant === 'overlay'">
      <button id="open-menu" class="btn" @click="menuOpen = true">打开菜单</button>
      <div v-if="menuOpen" class="menu" role="menu" @keydown.esc="menuOpen = false">
        <button id="only-closes" class="menu-item" role="menuitem" @click="menuOpen = false">只是关掉菜单</button>
        <button id="really-acts" class="menu-item" role="menuitem" @click="menuOpen = false; count++">真的做事</button>
      </div>
      <button id="open-dialog" class="btn" @click="dialogOpen = true">打开对话框</button>
    </template>
    <!-- 对话框里的「取消」关掉就算对，「确定」要做事 -->
    <div v-if="dialogOpen" class="modal-overlay" role="dialog" @keydown.esc="dialogOpen = false">
      <button id="cancel" class="btn" @click="dialogOpen = false">取消</button>
      <button id="discard" class="btn" @click="dialogOpen = false; count += 5">确定</button>
    </div>

    <!-- 当前标签页再点一次本来就不变；另一个标签页点了要切换 -->
    <div v-if="variant === 'tabs'" role="tablist">
      <button id="tab-a" class="tab" role="tab" :aria-selected="activeTab === 'a' ? 'true' : 'false'" @click="activeTab = 'a'">
        甲
      </button>
      <button id="tab-b" class="tab" role="tab" :aria-selected="activeTab === 'b' ? 'true' : 'false'" @click="activeTab = 'b'">
        乙
      </button>
    </div>
  </div>
</template>
