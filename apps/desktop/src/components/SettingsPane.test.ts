/**
 * SettingsPane 的「关于我们」：主动检查更新按钮——事件上抛给父组件（App 持有检查状态），
 * 检查进行中禁用并显示转圈，而不是可以连点的死按钮。
 */
import { describe, expect, it } from 'vitest';
import SettingsPane from './SettingsPane.vue';
import { mountAttached, settle } from '../test/mount';
import { buttonByText } from '../test/dom';

async function mountSettings(props: Record<string, unknown> = {}) {
  const { wrapper } = mountAttached(SettingsPane, { props });
  await settle();
  return wrapper;
}

/** 按稳定的 aria-label 定位（检查进行中时按钮文字会变成「检查中…」） */
const aboutButton = (wrapper: ReturnType<typeof mountAttached>['wrapper']) =>
  wrapper.find('[aria-label="检查更新"]');

describe('SettingsPane · 关于我们', () => {
  it('有主动检查更新的按钮，点击时向上抛 check-updates 事件', async () => {
    const wrapper = await mountSettings();
    // 先切到「关于我们」分区
    await buttonByText(wrapper, '关于我们').trigger('click');
    const button = aboutButton(wrapper);
    expect(button.exists()).toBe(true);

    await button.trigger('click');
    expect(wrapper.emitted('check-updates')).toHaveLength(1);
    wrapper.unmount();
  });

  it('检查进行中：按钮禁用、显示转圈与「检查中…」，不能连点', async () => {
    const wrapper = await mountSettings({ checkingUpdates: true });
    await buttonByText(wrapper, '关于我们').trigger('click');
    const button = aboutButton(wrapper);
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.text()).toContain('检查中…');
    expect(button.find('.spinner').exists()).toBe(true);
    expect(button.find('.spinner').attributes('aria-label')).toBe('正在检查更新');

    await button.trigger('click');
    expect(wrapper.emitted('check-updates')).toBeUndefined();
    wrapper.unmount();
  });

  it('空闲态没有转圈，按钮可用', async () => {
    const wrapper = await mountSettings({ checkingUpdates: false });
    await buttonByText(wrapper, '关于我们').trigger('click');
    const button = aboutButton(wrapper);
    expect(button.text()).toBe('检查更新');
    expect(button.attributes('disabled')).toBeUndefined();
    expect(button.find('.spinner').exists()).toBe(false);
    wrapper.unmount();
  });
});
