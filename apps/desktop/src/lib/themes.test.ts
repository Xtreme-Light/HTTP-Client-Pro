import { describe, expect, it } from 'vitest';
import {
  UI_THEMES,
  applyThemeVars,
  contrastRatio,
  derivePrimary,
  relativeLuminance,
} from './themes';
import globalCss from '../styles/global.css?raw';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const dark = UI_THEMES.find((t) => t.id === 'dark')!;
const light = UI_THEMES.find((t) => t.id === 'light')!;

describe('主色角色令牌（由强调色推导）', () => {
  it('深色主题的浅强调色配深色文字，悬停更亮', () => {
    const p = derivePrimary(dark.vars);
    expect(p['--primary']).toBe(dark.vars.accent);
    expect(p['--primary-fg']).toBe('#111111');
    expect(relativeLuminance(p['--primary-hover'])).toBeGreaterThan(
      relativeLuminance(dark.vars.accent),
    );
  });

  it('浅色主题的深强调色配白色文字，悬停更暗', () => {
    const p = derivePrimary(light.vars);
    expect(p['--primary']).toBe(light.vars.accent);
    expect(p['--primary-fg']).toBe('#ffffff');
    expect(relativeLuminance(p['--primary-hover'])).toBeLessThan(
      relativeLuminance(light.vars.accent),
    );
  });

  it('浅底沿用主题里已有的变量', () => {
    expect(derivePrimary(dark.vars)['--primary-soft']).toBe(dark.vars['accent-soft']);
  });

  it('八个主题里主色按钮的文字对比度都不低于 4.5:1（含悬停态）', () => {
    expect(UI_THEMES.length).toBeGreaterThanOrEqual(8);
    for (const theme of UI_THEMES) {
      const p = derivePrimary(theme.vars);
      expect(
        contrastRatio(p['--primary'], p['--primary-fg']),
        `${theme.id} 主色按钮文字`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(p['--primary-hover'], p['--primary-fg']),
        `${theme.id} 主色按钮悬停文字`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('applyThemeVars 把主色与链接色一起写到根元素', () => {
    applyThemeVars(light.vars);
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--primary')).toBe(light.vars.accent);
    expect(style.getPropertyValue('--primary-fg')).toBe('#ffffff');
    expect(style.getPropertyValue('--link')).toBe(light.vars.focus);
    applyThemeVars(dark.vars);
    expect(style.getPropertyValue('--primary-fg')).toBe('#111111');
    expect(style.getPropertyValue('--ring')).toBe(derivePrimary(dark.vars)['--ring']);
  });

  it('global.css 里的角色回退值与暗色主题的推导结果一致', () => {
    const expected: Record<string, string> = {
      ...derivePrimary(dark.vars),
      '--search-hit': dark.vars['search-hit'],
      '--search-hit-current': dark.vars['search-hit-current'],
    };
    for (const [key, value] of Object.entries(expected)) {
      const declaration = new RegExp(`^\\s*${key}:\\s*${escapeRegExp(value)};`, 'm');
      expect(globalCss, key).toMatch(declaration);
    }
  });
});

describe('链接色与焦点环', () => {
  it('八个主题里链接色在主内容区与面板底色上的对比度都不低于 4.5:1', () => {
    for (const theme of UI_THEMES) {
      const link = derivePrimary(theme.vars)['--link'];
      expect(contrastRatio(link, theme.vars['bg-base']), `${theme.id} 主内容区`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(link, theme.vars['bg-panel']), `${theme.id} 面板`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('焦点蓝对比度不够的主题自动调亮（暗色）或调暗（Solarized Light），够的原样沿用', () => {
    const solarized = UI_THEMES.find((t) => t.id === 'solarized-light')!;
    expect(contrastRatio(dark.vars.focus, dark.vars['bg-panel'])).toBeLessThan(4.5);
    expect(contrastRatio(solarized.vars.focus, solarized.vars['bg-panel'])).toBeLessThan(4.5);

    expect(relativeLuminance(derivePrimary(dark.vars)['--link'])).toBeGreaterThan(relativeLuminance(dark.vars.focus));
    expect(relativeLuminance(derivePrimary(solarized.vars)['--link'])).toBeLessThan(relativeLuminance(solarized.vars.focus));
    expect(derivePrimary(light.vars)['--link']).toBe(light.vars.focus);
  });
});

describe('颜色工具', () => {
  it('亮度与对比度按 WCAG 公式计算', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 1);
  });

  it('支持三位十六进制与 rgb() 写法，无法解析时返回 NaN', () => {
    expect(relativeLuminance('#fff')).toBeCloseTo(1, 5);
    expect(relativeLuminance('rgb(255, 0, 0)')).toBeCloseTo(0.2126, 3);
    expect(relativeLuminance('not-a-color')).toBeNaN();
  });
});
