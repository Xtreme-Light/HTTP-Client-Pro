/**
 * 请求分享 — 把请求块源码压缩编码进分享链接的 hash 段，接收方打开链接
 * 直接落地到那条请求（Docker 多人部署：内容在各人浏览器里，没有服务端
 * 文件可指路）。
 *
 * 设计取舍：
 * - 用 hash（`#…`）而不是查询串：fragment 不会随请求发到服务器，源码里的
 *   Authorization / token 不经过网络、不落服务端日志；
 * - 编码内容而不是服务端短链：容器重启不丢、不引入存储，别的部署实例也
 *   能打开同一条链接；
 * - deflate-raw + base64url 尽量缩短；环境不支持 CompressionStream 时
 *   退化为不压缩（`r=` 前缀，`z=` 为压缩）；超过长度上限明确报错。
 */

/** `z=` — deflate 压缩过；`r=` — 未压缩的降级格式 */
const DEFLATE_PREFIX = 'z';
const RAW_PREFIX = 'r';

/** 分享链接的软上限（hash 字符数）：超过它，多数地址栏 / 聊天工具会截断 */
export const MAX_SHARE_HASH_LENGTH = 30_000;

export interface SharePayload {
  /** 请求块源码（含上方 `# @insecure` 等标签行） */
  source: string;
  /** 要定位的请求名（`### 名字`），没有则为 null（落到第一个请求） */
  requestName: string | null;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function deflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

/**
 * 构造分享链接的 hash（含前导 `#`）。
 * 源码为空或超出长度上限时抛错（调用方把原因告诉用户）。
 */
export async function buildShareHash(source: string, requestName: string | null): Promise<string> {
  if (!source.trim()) throw new Error('这条请求还没有内容，没什么可分享的。');
  let payload: string;
  if (typeof CompressionStream === 'function') {
    payload = DEFLATE_PREFIX + toBase64Url(await deflate(source));
  } else {
    payload = RAW_PREFIX + toBase64Url(new TextEncoder().encode(source));
  }
  const hash = `#s=${payload}${requestName ? `&n=${encodeURIComponent(requestName)}` : ''}`;
  if (hash.length > MAX_SHARE_HASH_LENGTH) {
    throw new Error(
      `这个请求太大（链接需要 ${hash.length} 个字符，超过浏览器地址栏的安全长度），无法生成分享链接。`,
    );
  }
  return hash;
}

/**
 * 解析 `location.hash`（`#s=…&n=…`）。
 * 不是分享链接（没有 `#s=`）返回 null；链接损坏（base64 / inflate 失败、
 * 解出的不是文本）抛错，由调用方提示用户。
 */
export async function parseShareHash(hash: string): Promise<SharePayload | null> {
  if (!hash || !hash.startsWith('#s=')) return null;
  const params = new URLSearchParams(hash.slice(1));
  const s = params.get('s');
  if (!s) return null;
  const requestName = params.get('n');
  let source: string;
  try {
    source =
      s.startsWith(DEFLATE_PREFIX) && typeof DecompressionStream === 'function'
        ? await inflate(fromBase64Url(s.slice(1)))
        : // 降级格式（r=），或在缺失 CompressionStream 的环境里尽力按未压缩解
          new TextDecoder().decode(fromBase64Url(s.replace(/^[zr]/, '')));
  } catch {
    throw new Error('链接里的请求内容无法解码（复制时可能被截断）。');
  }
  if (!source || /[\uFFFD]/.test(source)) {
    throw new Error('链接里的请求内容无法解码（复制时可能被截断）。');
  }
  return { source, requestName };
}
