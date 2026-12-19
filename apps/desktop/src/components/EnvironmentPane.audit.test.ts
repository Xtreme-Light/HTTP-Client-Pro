/**
 * EnvironmentPane 运行时审计：空环境、有变量、新变量的名称已填 / 重复、改名出错、只剩一个环境、没有环境、
 * 新建与重命名对话框、环境很多——每个按钮点了都有效果，全程 console 安静。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import type { VueWrapper } from '@vue/test-utils';
import EnvironmentPane from './EnvironmentPane.vue';
import { useEnvironmentStore } from '../stores/environment';
import { auditButtons, formatProblems, type AuditReport, type AuditSession } from '../test/audit';
import { mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { freshPinia, mountAttached, settle } from '../test/mount';

// 审计类用例每次点击都从全新挂载出发，整套跑下来比普通单元测试慢；与其它文件并行时更慢
vi.setConfig({ testTimeout: 60_000 });

type Prepare = (pinia: Pinia, wrapper: VueWrapper<any>) => Promise<void> | void;

async function setup(prepare: Prepare): Promise<AuditSession> {
  localStorage.clear();
  const pinia = freshPinia();
  const { wrapper, capture } = mountAttached(EnvironmentPane, { pinia });
  // 删除确认是全局对话框，宿主挂在被测组件之后
  await mountDialogHost();
  await prepare(pinia, wrapper);
  await settle();
  return { wrapper, capture, pinia };
}

const empty: Prepare = () => {};

const withVars: Prepare = (pinia) => {
  const env = useEnvironmentStore(pinia);
  env.setVar('host', 'https://api.example.com');
  env.setVar('token', 'secret-token');
};

/** 「添加变量」在名称为空时是禁用的：填上名称才能审计到它 */
const newVarNamed: Prepare = async (_pinia, wrapper) => {
  await wrapper.find('[aria-label="新变量的名称"]').setValue('new-var');
};

/** 新变量的名称和已有的重复：行下有错误说明，「添加变量」禁用 */
const newVarDuplicate: Prepare = async (pinia, wrapper) => {
  useEnvironmentStore(pinia).setVar('token', 't');
  await wrapper.find('[aria-label="新变量的名称"]').setValue('token');
};

/** 给变量改名成重复的名字：那一行下面有错误说明 */
const renameError: Prepare = async (pinia, wrapper) => {
  const env = useEnvironmentStore(pinia);
  env.setVar('host', 'a.local');
  env.setVar('token', 't');
  // 等变量的行画出来
  await settle();
  const input = wrapper.find('.var-name[data-key="host"]');
  // setValue 会连 change 一起触发：这里要的就是「提交了一个重复的名字」
  await input.setValue('token');
  await input.trigger('keydown', { key: 'Enter' });
};

const singleEnv: Prepare = (pinia) => {
  useEnvironmentStore(pinia).removeEnv('staging');
};

const noEnv: Prepare = (pinia) => {
  const env = useEnvironmentStore(pinia);
  env.removeEnv('dev');
  env.removeEnv('staging');
};

const manyEnvs: Prepare = (pinia) => {
  const env = useEnvironmentStore(pinia);
  for (const name of ['production', 'preprod', 'local', 'docker-compose', 'kubernetes-cluster', 'edge']) env.addEnv(name);
};

const createDialog: Prepare = async (_pinia, wrapper) => {
  await wrapper.find('[aria-label="新建环境"]').trigger('click');
};

const createDialogNamed: Prepare = async (_pinia, wrapper) => {
  await createDialog(_pinia, wrapper);
  await wrapper.find('#env-name').setValue('production');
};

const renameDialog: Prepare = async (_pinia, wrapper) => {
  await wrapper.find('[aria-label="重命名环境 dev"]').trigger('click');
};

const states: [string, Prepare][] = [
  ['默认：两个空环境', empty],
  ['有变量', withVars],
  ['新变量的名称已填', newVarNamed],
  ['新变量的名称重复', newVarDuplicate],
  ['变量改名出错', renameError],
  ['只剩一个环境', singleEnv],
  ['没有环境', noEnv],
  ['环境很多', manyEnvs],
  ['新建环境对话框', createDialog],
  ['新建环境对话框（名称已填）', createDialogNamed],
  ['重命名环境对话框', renameDialog],
];

describe('EnvironmentPane 审计', () => {
  /** 各状态的审计报告。审计必须一个接一个跑（它们共用 document 与对话框宿主），结果留给后面的用例复用 */
  const reports = new Map<string, AuditReport>();
  async function run(state: string, prepare: Prepare): Promise<AuditReport> {
    let report = reports.get(state);
    if (!report) {
      report = await auditButtons({ state, setup: () => setup(prepare) });
      reports.set(state, report);
    }
    return report;
  }

  for (const [state, prepare] of states) {
    it(`${state}：每个按钮点了都有效果，console 安静`, async () => {
      const report = await run(state, prepare);
      expect(formatProblems(report.problems)).toBe('');
      expect(report.paths.length).toBeGreaterThan(0);
    });
  }

  it('审计确实走到了页签、动作按钮、变量的行、对话框和空状态里的按钮', async () => {
    const paths: string[] = [];
    for (const [state, prepare] of states) paths.push(...(await run(state, prepare)).paths);
    const labels = paths.join('\n');
    for (const label of [
      '「staging」', // 环境页签
      '「新建环境」', '「重命名环境 dev」', '「删除环境 dev」',
      '「添加变量」', '「删除变量 host」', '「删除变量 token」',
      '「创建」', '「取消」', '「删除」', // 对话框里的按钮
    ]) {
      expect(labels, `没有审计到「${label}」`).toContain(label);
    }
  });
});

afterEach(() => {
  unmountDialogHost();
});
