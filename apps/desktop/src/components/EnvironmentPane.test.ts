/**
 * EnvironmentPane 的行为：增删改变量、改名、切换 / 新建 / 重命名 / 删除环境，
 * 以及这些操作之后的焦点去向——触发元素消失时（删掉一行、按钮变成禁用）不能把焦点丢到页面开头。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import EnvironmentPane from './EnvironmentPane.vue';
import { useEnvironmentStore } from '../stores/environment';
import { clickDialogButton, currentModal, mountDialogHost, unmountDialogHost } from '../test/dialogs';
import { buttonByText } from '../test/dom';
import { freshPinia, mountAttached, settle } from '../test/mount';

type EnvStore = ReturnType<typeof useEnvironmentStore>;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  unmountDialogHost();
});

/** 挂上面板和全局对话框的宿主（删除确认走它） */
async function setup(prepare?: (env: EnvStore) => void): Promise<VueWrapper<any>> {
  const pinia = freshPinia();
  prepare?.(useEnvironmentStore(pinia));
  const { wrapper } = mountAttached(EnvironmentPane, { pinia });
  await mountDialogHost();
  await settle();
  return wrapper;
}

const env = (): EnvStore => useEnvironmentStore();
const tabTexts = (wrapper: VueWrapper<any>) => wrapper.findAll('[role="tab"]').map((t) => t.text());
const rowNames = (wrapper: VueWrapper<any>) =>
  wrapper.findAll('.var-name').map((input) => (input.element as HTMLInputElement).value);
const valueInput = (wrapper: VueWrapper<any>, key: string) => wrapper.find(`[aria-label="变量 ${key} 的值"]`);
const nameInput = (wrapper: VueWrapper<any>, key: string) => wrapper.find(`.var-name[data-key="${key}"]`);
const newNameInput = (wrapper: VueWrapper<any>) => wrapper.find('[aria-label="新变量的名称"]');
const stored = () => JSON.parse(localStorage.getItem('http-client-pro:envs')!) as Record<string, Record<string, string>>;

/**
 * 像真实打字一样只触发 input。测试工具的 setValue 会连 change 一起触发，
 * 而浏览器里 change 要等失焦或回车才有——改名正是靠它提交的。
 */
async function type(input: DOMWrapper<any>, value: string) {
  (input.element as HTMLInputElement).value = value;
  await input.trigger('input');
}

describe('EnvironmentPane · 切换环境', () => {
  it('环境显示成页签，当前环境是选中的；点另一个页签就切过去，显示它的变量', async () => {
    const wrapper = await setup((s) => {
      s.setVar('host', 'dev.local');
      s.setCurrent('staging');
      s.setVar('host', 'staging.local');
      s.setCurrent('dev');
    });
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((t) => t.text())).toEqual(['dev', 'staging']);
    expect(tabs[0]!.attributes('aria-selected')).toBe('true');
    expect((valueInput(wrapper, 'host').element as HTMLInputElement).value).toBe('dev.local');

    await tabs[1]!.trigger('click');

    expect(env().current).toBe('staging');
    expect(tabs[1]!.attributes('aria-selected')).toBe('true');
    expect(tabs[0]!.attributes('aria-selected')).toBe('false');
    expect((valueInput(wrapper, 'host').element as HTMLInputElement).value).toBe('staging.local');
  });

  it('页签上的方向键：→ 切到下一个并把焦点带过去，End 跳到最后，末尾绕回开头', async () => {
    const wrapper = await setup((s) => {
      s.addEnv('prod');
      s.addEnv('local');
    });
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((t) => t.text())).toEqual(['dev', 'staging', 'prod', 'local']);
    // 一组页签里只有一个 Tab 停靠点
    expect(tabs.map((t) => t.attributes('tabindex'))).toEqual(['0', '-1', '-1', '-1']);

    (tabs[0]!.element as HTMLElement).focus();
    await tabs[0]!.trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(env().current).toBe('staging');
    expect(document.activeElement).toBe(tabs[1]!.element);

    await tabs[1]!.trigger('keydown', { key: 'End' });
    await flushPromises();
    expect(env().current).toBe('local');
    expect(document.activeElement).toBe(tabs[3]!.element);

    await tabs[3]!.trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(env().current).toBe('dev');
    expect(document.activeElement).toBe(tabs[0]!.element);
    expect(tabs.map((t) => t.attributes('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
  });
});

describe('EnvironmentPane · 变量', () => {
  it('添加变量：写好名称和值点「添加变量」，新行出现、输入框清空、焦点留在名称框上，并自动保存', async () => {
    const wrapper = await setup();
    const add = buttonByText(wrapper, '添加变量');
    // 名称还没填：按钮是禁用的，不是点了没反应
    expect(add.attributes('disabled')).toBeDefined();

    await newNameInput(wrapper).setValue('host');
    expect(add.attributes('disabled')).toBeUndefined();
    await wrapper.find('[aria-label="新变量的值"]').setValue('api.example.com');
    await add.trigger('click');
    await settle();

    expect(env().vars).toEqual({ host: 'api.example.com' });
    expect(rowNames(wrapper)).toEqual(['host']);
    expect((newNameInput(wrapper).element as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(newNameInput(wrapper).element);
    expect(stored()).toEqual({ dev: { host: 'api.example.com' }, staging: {} });
  });

  it('名称不合法或重复时说明原因，「添加变量」保持禁用，不会存进去', async () => {
    const wrapper = await setup((s) => s.setVar('token', 't'));
    const add = buttonByText(wrapper, '添加变量');
    // 名称框为空时不提示
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);

    await newNameInput(wrapper).setValue('my var');
    expect(wrapper.find('[role="alert"]').text()).toBe('变量名只能包含字母、数字、下划线、点和横线。');
    expect(add.attributes('disabled')).toBeDefined();

    await newNameInput(wrapper).setValue('token');
    expect(wrapper.find('[role="alert"]').text()).toBe('「token」已经存在。换一个名字，或直接修改它的值。');
    expect(add.attributes('disabled')).toBeDefined();
    expect(env().vars).toEqual({ token: 't' });

    // 换成没被占用的名字：提示消失，可以添加了
    await newNameInput(wrapper).setValue('token2');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(add.attributes('disabled')).toBeUndefined();
  });

  it('名称框里按回车跳到值框，值框里按回车添加', async () => {
    const wrapper = await setup();
    const name = newNameInput(wrapper);
    const value = wrapper.find('[aria-label="新变量的值"]');
    (name.element as HTMLElement).focus();
    await name.setValue('host');
    await name.trigger('keydown', { key: 'Enter' });
    expect(document.activeElement).toBe(value.element);

    await value.setValue('h.local');
    await value.trigger('keydown', { key: 'Enter' });

    expect(env().vars).toEqual({ host: 'h.local' });
    // 添加后焦点回到名称框，可以接着添下一个
    expect(document.activeElement).toBe(name.element);
  });

  it('改值立刻生效并保存', async () => {
    const wrapper = await setup((s) => s.setVar('host', 'a.local'));

    await valueInput(wrapper, 'host').setValue('b.local');

    expect(env().resolve('host')).toBe('b.local');
    await settle();
    expect(stored().dev).toEqual({ host: 'b.local' });
  });

  it('给变量改名：回车提交，值跟着走、位置不变，焦点接在改名后的输入框上', async () => {
    const wrapper = await setup((s) => {
      s.setVar('host', 'a.local');
      s.setVar('token', 't');
    });
    const input = nameInput(wrapper, 'host');
    (input.element as HTMLElement).focus();
    await type(input, 'base-url');
    // 输入过程中只是草稿：store 里还是原名
    expect(env().vars).toEqual({ host: 'a.local', token: 't' });

    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();

    expect(env().vars).toEqual({ 'base-url': 'a.local', token: 't' });
    expect(rowNames(wrapper)).toEqual(['base-url', 'token']);
    expect(document.activeElement).toBe(nameInput(wrapper, 'base-url').element);
  });

  it('改名后点到别处（失焦）也会提交', async () => {
    const wrapper = await setup((s) => s.setVar('host', 'a.local'));

    await type(nameInput(wrapper, 'host'), 'renamed');
    await nameInput(wrapper, 'host').trigger('change');

    expect(env().vars).toEqual({ renamed: 'a.local' });
  });

  it('改名成重复或不合法的名字：在那一行下面说明原因，原变量不变，名字留在输入框里可以接着改', async () => {
    const wrapper = await setup((s) => {
      s.setVar('host', 'a.local');
      s.setVar('token', 't');
    });
    const input = nameInput(wrapper, 'host');

    await type(input, 'token');
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.find('[role="alert"]').text()).toBe('「token」已经存在。换一个名字，或直接修改它的值。');
    expect(env().vars).toEqual({ host: 'a.local', token: 't' });
    expect((input.element as HTMLInputElement).value).toBe('token');

    await type(input, 'host!');
    await input.trigger('change');
    expect(wrapper.find('[role="alert"]').text()).toBe('变量名只能包含字母、数字、下划线、点和横线。');
    expect(env().vars).toEqual({ host: 'a.local', token: 't' });

    // 改成合法的名字：提示消失，改名生效
    await type(input, 'base-url');
    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(env().vars).toEqual({ 'base-url': 'a.local', token: 't' });
  });

  it('改名时按 Esc 放弃：名字还原', async () => {
    const wrapper = await setup((s) => s.setVar('host', 'a.local'));

    await type(nameInput(wrapper, 'host'), 'other');
    await nameInput(wrapper, 'host').trigger('keydown', { key: 'Escape' });

    expect((nameInput(wrapper, 'host').element as HTMLInputElement).value).toBe('host');
    expect(env().vars).toEqual({ host: 'a.local' });
  });

  it('删除变量先确认：「取消」什么都不变、焦点回到「删除」；「删除」后那一行消失，焦点落到添加变量的名称框上', async () => {
    const wrapper = await setup((s) => s.setVar('token', 'secret'));
    const trigger = wrapper.find('[aria-label="删除变量 token"]');
    (trigger.element as HTMLElement).focus();
    await trigger.trigger('click');

    expect((await currentModal()).text()).toContain('将删除变量「token」，删除后无法恢复');
    await clickDialogButton('取消');
    expect(env().vars).toEqual({ token: 'secret' });
    expect(document.activeElement).toBe(trigger.element);

    await trigger.trigger('click');
    await clickDialogButton('删除');
    await settle();

    expect(env().vars).toEqual({});
    expect(wrapper.find('[aria-label="删除变量 token"]').exists()).toBe(false);
    // 触发元素已经不在了：焦点不能掉到 body
    expect(document.activeElement).toBe(newNameInput(wrapper).element);
  });

  it('环境里没有变量时说明「为什么空、怎么才有内容」', async () => {
    const wrapper = await setup();
    expect(wrapper.find('.env-empty').text()).toContain('环境「dev」里还没有变量');
    expect(wrapper.findAll('.var-item')).toHaveLength(0);
  });
});

describe('EnvironmentPane · 环境', () => {
  it('新建环境：填名字点「创建」，新环境出现并成为当前环境，焦点接到添加变量的名称框', async () => {
    const wrapper = await setup();
    await wrapper.find('[aria-label="新建环境"]').trigger('click');
    const create = buttonByText(wrapper, '创建');
    expect(create.attributes('disabled')).toBeDefined();
    // 打开后焦点就在名称框里
    expect(document.activeElement).toBe(wrapper.find('#env-name').element);

    await wrapper.find('#env-name').setValue('production');
    expect(create.attributes('disabled')).toBeUndefined();
    await create.trigger('click');
    await settle();

    expect(env().envNames).toEqual(['dev', 'staging', 'production']);
    expect(env().current).toBe('production');
    expect(wrapper.find('.modal').exists()).toBe(false);
    expect(tabTexts(wrapper)).toContain('production');
    expect(wrapper.find('.env-empty').text()).toContain('环境「production」里还没有变量');
    expect(document.activeElement).toBe(newNameInput(wrapper).element);
    expect(stored()).toHaveProperty('production');
  });

  it('新建环境时重名：说明原因，「创建」保持禁用；取消后什么都不变', async () => {
    const wrapper = await setup();
    await wrapper.find('[aria-label="新建环境"]').trigger('click');

    await wrapper.find('#env-name').setValue('staging');
    expect(wrapper.find('.modal [role="alert"]').text()).toBe('已经有一个叫「staging」的环境了。换一个名字，或直接切换过去。');
    expect(buttonByText(wrapper, '创建').attributes('disabled')).toBeDefined();

    await buttonByText(wrapper, '取消').trigger('click');
    expect(env().envNames).toEqual(['dev', 'staging']);
    expect(wrapper.find('.modal').exists()).toBe(false);
  });

  it('重命名环境：名字没变时「保存」是禁用的；改完页签和当前环境跟着变，变量还在', async () => {
    const wrapper = await setup((s) => {
      s.setCurrent('staging');
      s.setVar('host', 's.local');
    });
    await wrapper.find('[aria-label="重命名环境 staging"]').trigger('click');
    const input = wrapper.find('#env-name');
    expect((input.element as HTMLInputElement).value).toBe('staging');
    expect(buttonByText(wrapper, '保存').attributes('disabled')).toBeDefined();

    await input.setValue('dev');
    expect(wrapper.find('.modal [role="alert"]').text()).toBe('已经有一个叫「dev」的环境了。换一个名字，或直接切换过去。');
    expect(buttonByText(wrapper, '保存').attributes('disabled')).toBeDefined();

    await input.setValue('stage');
    await buttonByText(wrapper, '保存').trigger('click');
    await settle();

    expect(env().envNames).toEqual(['dev', 'stage']);
    expect(env().current).toBe('stage');
    expect(env().vars).toEqual({ host: 's.local' });
    expect(wrapper.find('.modal').exists()).toBe(false);
    expect(wrapper.find('[aria-label="重命名环境 stage"]').exists()).toBe(true);
    expect(stored()).toHaveProperty('stage', { host: 's.local' });
  });

  it('删除环境先确认，确认文案里写明会连带删掉几个变量；只剩一个时按钮禁用并说明原因，焦点落在当前页签上', async () => {
    const wrapper = await setup((s) => {
      s.setVar('a', '1');
      s.setVar('b', '2');
    });
    const trigger = wrapper.find('[aria-label="删除环境 dev"]');
    (trigger.element as HTMLElement).focus();
    await trigger.trigger('click');

    expect((await currentModal()).text()).toContain('将删除环境「dev」和其中的 2 个变量，删除后无法恢复');
    await clickDialogButton('删除');
    await settle();

    expect(env().envNames).toEqual(['staging']);
    expect(env().current).toBe('staging');
    expect(stored()).toEqual({ staging: {} });
    // 只剩一个环境：不能再删。按钮变成禁用时焦点正停在它上面——要挪走，不能掉到 body
    const deleteButton = wrapper.find('[aria-label="删除环境 staging"]');
    expect(deleteButton.attributes('disabled')).toBeDefined();
    expect(deleteButton.attributes('title')).toBe('至少保留一个环境');
    expect(document.activeElement).toBe(wrapper.find('[role="tab"]').element);
  });

  it('删除的环境里没有变量时，确认文案不提数量', async () => {
    const wrapper = await setup();
    await wrapper.find('[aria-label="删除环境 dev"]').trigger('click');

    expect((await currentModal()).text()).toContain('将删除环境「dev」，删除后无法恢复');
    await clickDialogButton('取消');
    expect(env().envNames).toEqual(['dev', 'staging']);
  });

  it('一个环境都没有时说明怎么才有内容；点「新建环境」创建后进入编辑', async () => {
    const wrapper = await setup((s) => {
      s.removeEnv('dev');
      s.removeEnv('staging');
    });
    expect(env().current).toBeNull();
    expect(wrapper.find('.env-none').text()).toContain('还没有环境');
    expect(wrapper.find('.env-header').exists()).toBe(false);

    await buttonByText(wrapper, '新建环境').trigger('click');
    await wrapper.find('#env-name').setValue('dev');
    await buttonByText(wrapper, '创建').trigger('click');
    await settle();

    expect(env().current).toBe('dev');
    expect(wrapper.find('.env-header').exists()).toBe(true);
    expect(document.activeElement).toBe(newNameInput(wrapper).element);
  });
});
