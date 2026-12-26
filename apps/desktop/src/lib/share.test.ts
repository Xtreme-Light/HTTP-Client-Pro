/**
 * 分享编码：源码 → hash → 解码 的往返一致，以及各失败路径都要说人话。
 * Node 20+ 自带 CompressionStream，压缩路径在单测里即可覆盖。
 */
import { describe, expect, it } from 'vitest';
import { buildShareHash, parseShareHash, MAX_SHARE_HASH_LENGTH } from './share';

const SOURCE = ['# @insecure', '### 登录', 'POST https://api.example.com/login', 'Content-Type: application/json', '', '{"user": "hash 不会发到服务器"}', ''].join('\n');

describe('buildShareHash / parseShareHash', () => {
  it('往返一致：源码与请求名原样恢复', async () => {
    const hash = await buildShareHash(SOURCE, '登录');
    expect(hash).toMatch(/^#s=z/);
    expect(hash).toContain('&n=' + encodeURIComponent('登录'));
    expect(await parseShareHash(hash)).toEqual({ source: SOURCE, requestName: '登录' });
  });

  it('压缩确实发生了：hash 明显短于源码', async () => {
    const big = Array.from({ length: 40 }, (_, i) => `### 请求${i}\nGET https://example.com/api/${i}\n`).join('\n');
    const hash = await buildShareHash(big, null);
    expect(hash.length).toBeLessThan(big.length);
  });

  it('请求名为 null 时不带 n= 参数', async () => {
    const hash = await buildShareHash(SOURCE, null);
    expect(hash).not.toContain('&n=');
    expect((await parseShareHash(hash))?.requestName).toBeNull();
  });

  it('降级格式（r= 前缀、未压缩）也能解析', async () => {
    const raw = 'r' + btoa(String.fromCharCode(...new TextEncoder().encode(SOURCE)))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(await parseShareHash(`#s=${raw}`)).toEqual({ source: SOURCE, requestName: null });
  });

  it('损坏的链接抛错且说人话，不是分享链接返回 null', async () => {
    await expect(parseShareHash('#s=z!!!!不是base64')).rejects.toThrow('无法解码');
    await expect(parseShareHash('#other=1')).resolves.toBeNull();
  });

  it('空源码与超大源码都明确报错', async () => {
    await expect(buildShareHash('   \n', null)).rejects.toThrow('还没有内容');
    // 随机文本几乎不可压缩，才能稳定超过长度上限
    const huge = Array.from({ length: 40_000 }, () => Math.random().toString(36).slice(2, 3)).join(' ');
    await expect(buildShareHash(huge, null)).rejects.toThrow('无法生成分享链接');
  });
});
