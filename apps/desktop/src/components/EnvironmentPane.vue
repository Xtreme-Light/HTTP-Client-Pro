<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import BaseModal from './BaseModal.vue';
import { showConfirm } from '../composables/useDialogs';
import { useEnvironmentStore } from '../stores/environment';

/**
 * 环境变量：切换环境，增删改变量。从顶栏的「环境变量」按钮打开成一个标签页。
 * 改动即时生效并自动保存——执行请求、「复制为 cURL」和编辑器里的变量补全读的都是这份 store。
 */
const envStore = useEnvironmentStore();

/* ================= 环境 ================= */

/** 名称对话框的两种用途：新建环境 / 重命名当前环境 */
const envDialog = ref<'create' | 'rename' | null>(null);
const envName = ref('');

const envNameError = computed(() => {
  const name = envName.value.trim();
  if (!name) return '请输入环境名称。';
  if (name === '__proto__') return '这个名称不能用，请换一个。';
  // 重命名时，正在改的这个环境不算重名
  const others = envStore.envNames.filter((n) => !(envDialog.value === 'rename' && n === envStore.current));
  if (others.includes(name)) return `已经有一个叫「${name}」的环境了。换一个名字，或直接切换过去。`;
  return null;
});

/** 重命名时名字没变：没什么可保存的 */
const envNameUnchanged = computed(
  () => envDialog.value === 'rename' && envName.value.trim() === envStore.current,
);

function openEnvDialog(mode: 'create' | 'rename') {
  envName.value = mode === 'rename' ? (envStore.current ?? '') : '';
  envDialog.value = mode;
}

async function confirmEnvDialog() {
  if (envNameError.value || envNameUnchanged.value) return;
  const mode = envDialog.value;
  const name = envName.value.trim();
  if (mode === 'create') {
    envStore.addEnv(name);
    // 新建完就切过去：接下来要做的是往里面添变量
    envStore.setCurrent(name);
  } else if (envStore.current) {
    envStore.renameEnv(envStore.current, name);
  }
  envDialog.value = null;
  if (mode === 'create') {
    // 等对话框把焦点还给触发按钮之后，把焦点接到「添加变量」的名称框上
    await nextTick();
    newNameEl.value?.focus();
  }
}

const variableCount = computed(() => Object.keys(envStore.vars).length);

/** 至少保留一个环境 */
const canDeleteEnv = computed(() => envStore.envNames.length > 1);

async function deleteEnv() {
  const name = envStore.current;
  if (!name || !canDeleteEnv.value) return;
  const vars = variableCount.value;
  const ok = await showConfirm(
    vars > 0
      ? `将删除环境「${name}」和其中的 ${vars} 个变量，删除后无法恢复。`
      : `将删除环境「${name}」，删除后无法恢复。`,
    { title: '删除环境', confirmText: '删除', danger: true },
  );
  if (!ok || envStore.current !== name) return;
  envStore.removeEnv(name);
  if (!canDeleteEnv.value) {
    // 只剩一个环境时「删除环境」会变成禁用，而焦点正停在它上面：不能跟着掉到页面开头
    await nextTick();
    envTabsEl.value?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]')?.focus();
  }
}

/* ---- 环境页签：一组里只有一个 Tab 停靠点，方向键在页签间走 ---- */

const envTabsEl = ref<HTMLElement | null>(null);
const focusedEnv = ref<string | null>(null);

/** Tab 的停靠点：最近聚焦过的页签，否则当前环境 */
const tabStop = computed(() => {
  const names = envStore.envNames;
  if (focusedEnv.value && names.includes(focusedEnv.value)) return focusedEnv.value;
  return envStore.current ?? names[0] ?? null;
});

function onEnvKeydown(e: KeyboardEvent, index: number) {
  const names = envStore.envNames;
  if (names.length === 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const last = names.length - 1;
  const target =
    e.key === 'Home' ? 0
    : e.key === 'End' ? last
    : e.key === 'ArrowLeft' ? (index - 1 + names.length) % names.length
    : (index + 1) % names.length;
  envStore.setCurrent(names[target]!);
  focusedEnv.value = names[target]!;
  void nextTick(() => envTabsEl.value?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus());
}

/* ================= 变量 ================= */

const variables = computed(() => Object.keys(envStore.vars));

const newNameEl = ref<HTMLInputElement | null>(null);
const newValueEl = ref<HTMLInputElement | null>(null);
const newName = ref('');
const newValue = ref('');

/**
 * 变量名只能用这些字符——和编辑器识别 `{{变量名}}` 的写法一致
 * （`lib/codemirror/extensions.ts` 的 VAR_RE）。再宽的名字存得进去，编辑器却不认。
 */
const VAR_NAME_RE = /^[A-Za-z0-9_.-]+$/;

function varNameError(name: string): string | null {
  if (!name) return '请输入变量名。';
  if (!VAR_NAME_RE.test(name)) return '变量名只能包含字母、数字、下划线、点和横线。';
  if (envStore.isDefined(name)) return `「${name}」已经存在。换一个名字，或直接修改它的值。`;
  return null;
}

const trimmedNewName = computed(() => newName.value.trim());
/** 输入了名字才提示问题；名字为空时只是把「添加变量」禁用 */
const newNameError = computed(() => (trimmedNewName.value ? varNameError(trimmedNewName.value) : null));
const canAdd = computed(() => trimmedNewName.value !== '' && newNameError.value === null);

function addVar() {
  if (!canAdd.value) return;
  envStore.setVar(trimmedNewName.value, newValue.value);
  newName.value = '';
  newValue.value = '';
  // 焦点留在名称框上，可以接着添下一个
  newNameEl.value?.focus();
}

async function deleteVar(key: string) {
  const ok = await showConfirm(`将删除变量「${key}」，删除后无法恢复。`, {
    title: '删除变量',
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  cancelRename(key);
  envStore.deleteVar(key);
  // 这一行的「删除」按钮（对话框的触发元素）已经不在了：把焦点接到「添加变量」的名称框上，不要掉到页面开头
  await nextTick();
  newNameEl.value?.focus();
}

/* ---- 改名：输入过程中只记草稿，失焦或回车时才写回 store ---- */

const rowsEl = ref<HTMLElement | null>(null);

/** 正在改名的变量：原名 → 输入框里的文字 */
const renaming = ref<Record<string, string>>({});
const renameError = ref<{ key: string; message: string } | null>(null);

function editName(oldKey: string, e: Event) {
  renaming.value[oldKey] = (e.target as HTMLInputElement).value;
}

/**
 * 提交改名。`keepFocus`：回车提交时把焦点接到改名后的输入框上——
 * 这一行的键变了，界面上是个新建的元素，不接的话键盘操作就断了。
 */
function commitRename(oldKey: string, keepFocus: boolean) {
  const draft = renaming.value[oldKey];
  if (draft === undefined) return;
  const next = draft.trim();
  const error = next === oldKey ? null : varNameError(next);
  if (error) {
    renameError.value = { key: oldKey, message: error };
    return;
  }
  delete renaming.value[oldKey];
  renameError.value = null;
  if (next === oldKey) return;
  envStore.renameVar(oldKey, next);
  if (keepFocus) {
    void nextTick(() => rowsEl.value?.querySelector<HTMLInputElement>(`.var-name[data-key="${next}"]`)?.focus());
  }
}

/** Esc：放弃这次改名，名字还原 */
function cancelRename(oldKey: string) {
  delete renaming.value[oldKey];
  if (renameError.value?.key === oldKey) renameError.value = null;
}

// 换了环境，上一段没提交的改名草稿就不要了
watch(
  () => envStore.current,
  () => {
    renaming.value = {};
    renameError.value = null;
  },
);
</script>

<template>
  <div class="env-pane">
    <div v-if="!envStore.current" class="empty-state env-none">
      <p>还没有环境。新建一个环境，再往里面添加变量。</p>
      <button class="btn btn-primary" @click="openEnvDialog('create')">新建环境</button>
    </div>

    <template v-else>
      <div class="env-header">
        <div ref="envTabsEl" class="env-tabs" role="tablist" aria-label="环境">
          <button
            v-for="(name, index) in envStore.envNames"
            :key="name"
            class="tab env-tab"
            :class="{ active: name === envStore.current }"
            role="tab"
            :aria-selected="name === envStore.current ? 'true' : 'false'"
            :tabindex="tabStop === name ? 0 : -1"
            :title="name"
            @focus="focusedEnv = name"
            @click="envStore.setCurrent(name)"
            @keydown="onEnvKeydown($event, index)"
          >
            <span class="truncate env-tab-name">{{ name }}</span>
          </button>
        </div>
        <div class="env-actions">
          <button class="icon-btn" title="新建环境" aria-label="新建环境" @click="openEnvDialog('create')">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
              <path d="M8 3.5v9M3.5 8h9" />
            </svg>
          </button>
          <button
            class="icon-btn"
            title="重命名环境"
            :aria-label="`重命名环境 ${envStore.current}`"
            @click="openEnvDialog('rename')"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M11 2.5l2.5 2.5L6 12.5l-3.5 1 1-3.5z" />
              <path d="M9.5 4l2.5 2.5" />
            </svg>
          </button>
          <button
            class="icon-btn danger"
            :title="canDeleteEnv ? `删除环境 ${envStore.current}` : '至少保留一个环境'"
            :aria-label="`删除环境 ${envStore.current}`"
            :disabled="!canDeleteEnv"
            @click="deleteEnv"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.5h6.8l.6-8.5" />
            </svg>
          </button>
        </div>
      </div>

      <div class="env-content">
        <p class="env-intro">
          请求里写 <code v-pre>{{变量名}}</code> 引用变量；执行请求和「复制为 cURL」时用的是当前环境的值。
        </p>

        <h3 class="section-title">变量<span class="env-count">{{ variables.length }}</span></h3>

        <div v-if="variables.length === 0" class="empty-state env-empty">
          <p>环境「{{ envStore.current }}」里还没有变量。在下面添加一个，请求里就能引用它。</p>
        </div>

        <div v-else ref="rowsEl" class="var-rows">
          <div class="var-row var-head" aria-hidden="true">
            <span>名称</span>
            <span>值</span>
            <span />
          </div>
          <div v-for="key in variables" :key="key" class="var-row var-item">
            <input
              class="input mono var-name"
              :data-key="key"
              :value="renaming[key] ?? key"
              :aria-label="`变量 ${key} 的名称`"
              autocomplete="off"
              spellcheck="false"
              @input="editName(key, $event)"
              @change="commitRename(key, false)"
              @keydown.enter.prevent="commitRename(key, true)"
              @keydown.esc.prevent="cancelRename(key)"
            >
            <input
              class="input mono"
              v-model="envStore.vars[key]"
              :aria-label="`变量 ${key} 的值`"
              autocomplete="off"
              spellcheck="false"
            >
            <button class="icon-btn danger" :title="`删除变量 ${key}`" :aria-label="`删除变量 ${key}`" @click="deleteVar(key)">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.5h6.8l.6-8.5" />
              </svg>
            </button>
            <p v-if="renameError?.key === key" class="field-error var-error" role="alert">{{ renameError.message }}</p>
          </div>
        </div>

        <!-- 钉在面板底部：编辑区很矮（800×600）时不用滚动就能找到它，只有上面的变量列表在滚 -->
        <div class="var-add-bar">
          <div class="var-row">
            <input
              ref="newNameEl"
              v-model="newName"
              class="input mono"
              aria-label="新变量的名称"
              placeholder="名称"
              autocomplete="off"
              spellcheck="false"
              @keydown.enter.prevent="newValueEl?.focus()"
            >
            <input
              ref="newValueEl"
              v-model="newValue"
              class="input mono"
              aria-label="新变量的值"
              placeholder="值"
              autocomplete="off"
              spellcheck="false"
              @keydown.enter="addVar"
            >
            <button class="btn" :disabled="!canAdd" @click="addVar">添加变量</button>
            <p v-if="newNameError" class="field-error var-error" role="alert">{{ newNameError }}</p>
          </div>
        </div>
      </div>
    </template>

    <!-- 新建 / 重命名环境共用一个对话框 -->
    <BaseModal
      :open="envDialog !== null"
      :title="envDialog === 'rename' ? '重命名环境' : '新建环境'"
      size="narrow"
      @close="envDialog = null"
    >
      <div class="field">
        <label class="field-label" for="env-name">环境名称</label>
        <input
          id="env-name"
          v-model="envName"
          class="input"
          placeholder="例如 production"
          autofocus
          @keyup.enter="confirmEnvDialog"
        >
        <p v-if="envName.trim() && envNameError" class="field-error" role="alert">{{ envNameError }}</p>
      </div>
      <template #actions>
        <button class="btn" @click="envDialog = null">取消</button>
        <button class="btn btn-primary" :disabled="!!envNameError || envNameUnchanged" @click="confirmEnvDialog">
          {{ envDialog === 'rename' ? '保存' : '创建' }}
        </button>
      </template>
    </BaseModal>
  </div>
</template>

<style scoped>
.env-pane {
  /* 与共享页签 .tab 同高（见 controls.css）：动作按钮按它在页签这一行里垂直居中 */
  --tab-h: calc(30px * var(--font-scale, 1));

  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-base);
  overflow: hidden;
}

.env-none p {
  margin: 0;
}

/* ---------- 顶栏：环境页签 + 动作 ---------- */

.env-header {
  display: flex;
  flex: none;
  align-items: flex-end;
  min-height: var(--tab-h);
  padding-left: var(--space-2);
  padding-right: var(--space-1);
  border-bottom: 1px solid var(--border);
  background: var(--bg-panel);
}

/*
 * 页签里的文字要能截断（名字可能很长）。共享的 .tab 为了垂直居中把行高压到 1，
 * 而字体上下沿比一行高——放在 overflow: hidden 的容器里就会被切掉两像素（g、y 的下伸笔画）。
 * 这里把文字自己的行高放开：容器仍然由页签居中。
 */
.env-tab-name {
  line-height: 1.5;
}

/* 环境多或名字长时页签换行，不出现横向滚动 */
.env-tabs {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  row-gap: var(--space-1);
  min-width: 0;
}

.env-tab {
  max-width: calc(200px * var(--font-scale, 1));
}

.env-actions {
  display: flex;
  flex: none;
  gap: var(--space-1);
  margin-bottom: calc((var(--tab-h) - var(--control-h-sm)) / 2);
}

/* ---------- 内容 ---------- */

.env-content {
  flex: 1;
  width: 100%;
  max-width: 960px;
  /* 底部的留白放在添加条自己身上（它要贴着面板底边） */
  padding: var(--space-4) var(--space-5) 0;
  overflow-y: auto;
  /* 让下面的 @container 能问「内容区现在有多高」 */
  container-type: size;
}

.env-intro {
  margin: 0 0 var(--space-4);
  color: var(--fg-secondary);
  line-height: 1.6;
}

.env-intro code {
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--bg-input);
  color: var(--fg);
  font-family: var(--font-editor);
}

.env-count {
  margin-left: var(--space-2);
  color: var(--fg-muted);
  font-size: calc(12px * var(--font-scale, 1));
  font-weight: 400;
}

.env-empty {
  flex: none;
  margin-bottom: var(--space-3);
  border-radius: var(--radius-lg);
  background: var(--bg-panel);
}

.env-empty p {
  margin: 0;
}

/* ---------- 变量表：名称 | 值 | 删除 ---------- */

.var-rows {
  margin-bottom: var(--space-3);
}

.var-row {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr) auto;
  column-gap: var(--space-2);
  row-gap: var(--space-1);
  align-items: center;
}

.var-head {
  margin-bottom: var(--space-1);
  color: var(--fg-muted);
  font-size: calc(12px * var(--font-scale, 1));
}

.var-item {
  margin-bottom: var(--space-2);
}

/* 钉在滚动区的底边，盖住从它下面滚过去的行；内容装得下时就停在列表后面的自然位置上 */
.var-add-bar {
  position: sticky;
  bottom: 0;
  padding: var(--space-2) 0 var(--space-4);
  border-top: 1px solid var(--border);
  background: var(--bg-base);
}

/*
 * 内容区矮到连说明、标题、一行变量和添加条都放不下（最小的窗口 + 最大的字号）时，添加条不再钉住——
 * 否则它会把上面所有内容都盖住。回到列表后面的正常位置，整个区域一起滚动。
 */
@container (max-height: 15em) {
  .var-add-bar {
    position: static;
  }
}

/* 出错说明占满一整行，落在输入框下面 */
.var-error {
  grid-column: 1 / -1;
}
</style>
