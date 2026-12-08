import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';

const STORAGE_KEY = 'http-client-pro:envs';
const CURRENT_KEY = 'http-client-pro:current-env';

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
    if (!hasEnv(name)) {
      envs.value[name] = {};
    }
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
    setCurrent, setVar, deleteVar, addEnv, removeEnv,
    load, persist,
  };
});
