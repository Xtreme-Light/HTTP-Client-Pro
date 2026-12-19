import { computed, nextTick, onUnmounted, ref, type CSSProperties, type HTMLAttributes } from 'vue';

/**
 * 右键菜单 / 下拉菜单的共用逻辑：定位、关闭时机、键盘操作。
 *
 * 用法（菜单元素上 `ref` + `v-bind`）：
 * ```vue
 * <div v-if="menuOpen" ref="menuEl" class="menu" v-bind="menuBind">
 *   <button class="menu-item" @click="…">…</button>
 * </div>
 * ```
 * 定位不靠估算：菜单渲染出来后量实际尺寸，再钳制到视口内（贴边弹出也不会被裁掉）。
 */

/** 菜单锚点：鼠标坐标（右键菜单），或某个元素的正下方（下拉菜单） */
export type MenuAnchor =
  | { kind: 'point'; x: number; y: number }
  | { kind: 'below'; el: HTMLElement; align?: 'start' | 'end' };

export interface OpenMenuOptions {
  /** 键盘唤出（Shift+F10 / 菜单键）时置 true：焦点移入第一个可用菜单项，关闭后归还 */
  focus?: boolean;
}

/** 菜单与视口边缘的最小间距（px） */
const MARGIN = 4;
const ENABLED_ITEM = '.menu-item:not(:disabled)';

interface MenuState<T> {
  data: T;
  /** 按下它不算「点击外部」的元素：下拉菜单的触发按钮，否则再次点击无法收起 */
  trigger: HTMLElement | null;
  /** 打开时是否把焦点移进了菜单（只有这时关闭才归还焦点） */
  focusInMenu: boolean;
  returnFocus: HTMLElement | null;
}

/** 键盘唤出右键菜单的按键：菜单键，或 Shift+F10 */
export function isContextMenuKey(e: KeyboardEvent): boolean {
  return e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
}

export function useContextMenu<T = undefined>(options: { onClose?: () => void } = {}) {
  const state = ref<MenuState<T> | null>(null);
  const menuEl = ref<HTMLElement | null>(null);
  const style = ref<CSSProperties>({});

  const isOpen = computed(() => state.value !== null);
  const data = computed(() => (state.value ? state.value.data : undefined));

  /* ---------------- 定位 ---------------- */

  /** 按菜单的实测尺寸计算位置，并钳制到视口内 */
  function place(menu: HTMLElement, anchor: MenuAnchor) {
    const { width, height } = menu.getBoundingClientRect();
    let x: number;
    let y: number;
    if (anchor.kind === 'point') {
      x = anchor.x;
      y = anchor.y;
    } else {
      const rect = anchor.el.getBoundingClientRect();
      x = anchor.align === 'end' ? rect.right - width : rect.left;
      y = rect.bottom + MARGIN;
    }
    // 菜单比视口还大（超高菜单由 .menu 的 max-height 兜底）时贴边留出边距
    const maxX = Math.max(MARGIN, window.innerWidth - width - MARGIN);
    const maxY = Math.max(MARGIN, window.innerHeight - height - MARGIN);
    style.value = {
      left: `${Math.round(Math.min(Math.max(x, MARGIN), maxX))}px`,
      top: `${Math.round(Math.min(Math.max(y, MARGIN), maxY))}px`,
    };
  }

  /* ---------------- 关闭 ---------------- */

  function detach() {
    document.removeEventListener('mousedown', onDocMouseDown, true);
    document.removeEventListener('keydown', onDocKeydown, true);
    document.removeEventListener('scroll', close, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('blur', close);
  }

  function close() {
    const current = state.value;
    if (!current) return;
    // 菜单这一刻还在文档里（下一帧才移除），能看出焦点是不是落在它的某个菜单项上
    const focusOnItem = !!menuEl.value?.contains(document.activeElement);
    state.value = null;
    style.value = {};
    detach();
    // 键盘唤出的菜单，或者被点中的那个菜单项正占着焦点：菜单要消失了，把焦点接回去，
    // 否则焦点会掉到 body。归还目标多半就是右键点中的那一行（浏览器右键时会聚焦它）；
    // 菜单项接着打开的对话框也会把它记成自己的归还目标。
    if ((current.focusInMenu || focusOnItem) && current.returnFocus?.isConnected) current.returnFocus.focus();
    options.onClose?.();
  }

  async function open(anchor: MenuAnchor, data: T, opts: OpenMenuOptions = {}) {
    const active = document.activeElement;
    const returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    // 已开着时直接换目标，不复用之前的焦点记录
    state.value = {
      data,
      trigger: anchor.kind === 'below' ? anchor.el : null,
      focusInMenu: opts.focus === true,
      returnFocus,
    };
    await nextTick();
    const menu = menuEl.value;
    if (!menu || !isOpen.value) return;
    place(menu, anchor);
    detach();
    document.addEventListener('mousedown', onDocMouseDown, true);
    document.addEventListener('keydown', onDocKeydown, true);
    document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    if (opts.focus) menu.querySelector<HTMLElement>(ENABLED_ITEM)?.focus();
  }

  /* ---------------- 文档级关闭时机 ---------------- */

  function onDocMouseDown(e: MouseEvent) {
    const menu = menuEl.value;
    const trigger = state.value?.trigger;
    if (e.target instanceof Node) {
      if (menu?.contains(e.target)) return;
      if (trigger?.contains(e.target)) return;
    }
    close();
  }

  function onDocKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }

  /* ---------------- 菜单内键盘操作 ---------------- */

  function onMenuKeydown(e: KeyboardEvent) {
    const menu = menuEl.value;
    if (!menu) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      // 不拦截：关闭菜单，焦点按浏览器默认顺序移走
      close();
      return;
    }
    const items = [...menu.querySelectorAll<HTMLElement>(ENABLED_ITEM)];
    const count = items.length;
    if (count === 0) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    switch (e.key) {
      case 'ArrowDown':
        next = current === count - 1 ? 0 : current + 1;
        break;
      case 'ArrowUp':
        next = current <= 0 ? count - 1 : current - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = count - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    items[next]!.focus();
  }

  onUnmounted(close);

  /** 绑到菜单元素上：语义角色、定位、键盘操作，以及阻止点击 / 右键冒泡 */
  const menuBind = computed<HTMLAttributes>(() => ({
    role: 'menu',
    style: style.value,
    onKeydown: onMenuKeydown,
    onClick: (e: Event) => e.stopPropagation(),
    onContextmenu: (e: Event) => {
      // 不冒泡：菜单常常挂在也监听 contextmenu 的容器里（标签栏、文件树），否则右键菜单自己会被替换掉
      e.preventDefault();
      e.stopPropagation();
    },
  }));

  return { isOpen, data, menuEl, menuBind, open, close };
}
