import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';

const STORAGE_KEY = 'http-client-pro:envs';
const CURRENT_KEY = 'http-client-pro:current-env';

/** 把 `from` 这个键改名成 `to`，其余键的先后顺序不变 */
function renameKey<T>(obj: Record<string, T>, from: string, to: string): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(obj)) out[key === from ? to : key] = value;
  return out;
}

export const useEnvironmentStore = defineStore('environment', () => {
  const envs = ref<Record<string, Record<string, string>>>({
    dev: {},
    staging: {},
  });
  const current = ref<string | null>('dev');

  const vars = computed(() => {
    if (!current.value) return {};
    return envs.value[current.value] ?? {};
  });

  const envNames = computed(() => Object.keys(envs.value));

  function resolve(name: string): string | undefined {
    return Object.prototype.hasOwnProperty.call(vars.value, name) ? vars.value[name] : undefined;
  }

  /** 自有属性才算 — `name in envs` 对 constructor 这类原型链上的名字也为 true */
  function hasEnv(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(envs.value, name);
  }

  function setCurrent(name: string) {
    if (hasEnv(name)) {
      current.value = name;
    }
  }

  function setVar(key: string, value: string) {
    if (!current.value) return;
    if (!envs.value[current.value]) {
      envs.value[current.value] = {};
    }
    envs.value[current.value][key] = value;
  }

  function deleteVar(key: string) {
    if (!current.value) return;
    delete envs.value[current.value]?.[key];
  }

  function addEnv(name: string) {
    // `__proto__` 当键写进去改的是对象的原型，不是添加一个环境
    if (name === '__proto__' || hasEnv(name)) return;
    envs.value[name] = {};
  }

  /**
   * 给当前环境里的变量改名。变量留在原来的位置——先删再加会把它挪到最后。
   * 新名字已被占用时不动（校验在界面上做）。
   */
  function renameVar(oldKey: string, newKey: string) {
    const name = current.value;
    const env = name ? envs.value[name] : undefined;
    if (!name || !env || !Object.prototype.hasOwnProperty.call(env, oldKey) || oldKey === newKey) return;
    if (Object.prototype.hasOwnProperty.call(env, newKey)) return;
    envs.value[name] = renameKey(env, oldKey, newKey);
  }

  /** 环境改名，位置不变，当前环境跟着走。新名字已被占用时不动。 */
  function renameEnv(oldName: string, newName: string) {
    if (!hasEnv(oldName) || !newName || newName === oldName || newName === '__proto__' || hasEnv(newName)) return;
    envs.value = renameKey(envs.value, oldName, newName);
    if (current.value === oldName) current.value = newName;
  }

  function removeEnv(name: string) {
    delete envs.value[name];
    if (current.value === name) {
      current.value = Object.keys(envs.value)[0] ?? null;
    }
  }

  function isDefined(name: string): boolean {
    return resolve(name) !== undefined;
  }

  /**
   * 校验 localStorage 里的数据形状：每个环境必须是「变量名 → 值」的映射。
   * 形状不对的环境整个丢弃，映射里非字符串的值转成字符串 — 否则一个损坏的
   * 条目会让 vars 变成字符串 / 数组，被原样发给后端。
   */
  function sanitizeEnvs(raw: unknown): Record<string, Record<string, string>> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, Record<string, string>> = {};
    for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const vars: Record<string, string> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v == null) continue;
        if (typeof v === 'string') vars[k] = v;
        else if (typeof v === 'number' || typeof v === 'boolean') vars[k] = String(v);
      }
      out[name] = vars;
    }
    return out;
  }

  /** 从 localStorage 加载 */
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        // 数组 / 标量不是环境表，保持默认值不动
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          envs.value = sanitizeEnvs(parsed);
        }
      }
      const cur = localStorage.getItem(CURRENT_KEY);
      if (cur && hasEnv(cur)) {
        current.value = cur;
      }
      // 当前环境随校验被丢弃时，退到剩下的第一个环境
      if (!current.value || !hasEnv(current.value)) {
        current.value = Object.keys(envs.value)[0] ?? null;
      }
    } catch { /* */ }
  }

  /** 持久化到 localStorage */
  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(envs.value));
      if (current.value) {
        localStorage.setItem(CURRENT_KEY, current.value);
      }
    } catch { /* */ }
  }

  // 自动持久化
  watch(envs, () => persist(), { deep: true });
  watch(current, () => persist());

  return {
    envs, current, vars, envNames,
    resolve, isDefined,
    setCurrent, setVar, deleteVar, renameVar, addEnv, renameEnv, removeEnv,
    load, persist,
  };
});
