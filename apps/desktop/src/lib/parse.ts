/**
 * 轻量 .http block 分割器 — 仅用于编辑器 UX（块识别、表单渲染）。
 * 完整语法分析在服务端 http-core::parser 完成，这里不做。
 */

const HTTP_METHODS = [
  'GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'CONNECT', 'PATCH', 'OPTIONS', 'TRACE',
] as const;

export interface Block {
  /** 从 `### comment` 提取的请求名，无则为 null */
  name: string | null;
  /** 0-based 起始行号（含 `###` 行本身） */
  startLine: number;
  /**
   * 0-based 源码切片起点 — 执行 / 复制整个块时从这里截到 endLine。
   * 与 startLine 的区别：未命名请求上方紧邻的注释（`# @no-redirect` 等）也属于它。
   */
  sourceStartLine: number;
  /** 0-based 结束行号（含，exclusive） */
  endLine: number;
  method: string;
  /** 请求目标（URL 或 path） */
  target: string;
  /** 解析出的 header 列表 */
  headers: HeaderLine[];
  /** 请求体文本（不含前后空行，不含注释行）；请求体来自文件时为空串 */
  body: string;
  /** `< ./file` — 请求体来自该文件（规范 3.2.3 的单行 input-file-ref） */
  bodyFileRef: string | null;
  /** response handler 脚本（> {% ... %} 或 > file） */
  handler: string | null;
  /** response ref（<> file） */
  responseRef: string | null;
}

export interface HeaderLine {
  name: string;
  value: string;
  /** 该 header 在块内的 0-based 行号（相对于块起始行） */
  lineIndex: number;
}

export interface VarRef {
  name: string;
  from: number;
  to: number;
}

const METHOD_RE = new RegExp(
  `^\\s*(${HTTP_METHODS.join('|')})\\s+(\\S+)`,
  'i',
);

/** 行注释（规范 2.4）：`#` 或 `//` 开头，可带缩进。`###` 分隔符由调用方先行判断。 */
function isComment(text: string): boolean {
  return text.startsWith('#') || text.startsWith('//');
}

/** 这一行是否是文件内变量声明（对整个文件生效，由后端在执行时替换） */
export function isFileVariableLine(line: string): boolean {
  return /^(?:(?:#|\/\/)\s*)?@[A-Za-z0-9_-]+\s*=/.test(line.trim());
}

const HANDLER_SCRIPT_RE = /^>\s*\{%/;
const HANDLER_FILE_RE = /^>\s*\S/;
const RESPONSE_REF_RE = /^<>\s*\S/;
const PRE_REQUEST_SCRIPT_RE = /^<\s*\{%/;
const BODY_FILE_REF_RE = /^<\s+(\S.*?)$/;

/**
 * 解析单个 block 内的 headers / body / handler / responseRef。
 *
 * 只认后端文法里属于这些字段的内容；前置脚本、`>>` 输出重定向、文件变量
 * 声明与注释都没有对应的表单字段，留在原文里（执行 / 复制时发原始切片）。
 */
function parseBlockBody(
  lines: string[],
  startIndex: number,
  endIndex: number,
): Pick<Block, 'headers' | 'body' | 'bodyFileRef' | 'handler' | 'responseRef'> {
  const headers: HeaderLine[] = [];
  const bodyLines: string[] = [];
  let handler: string | null = null;
  let responseRef: string | null = null;
  let inBody = false;

  for (let i = startIndex; i < endIndex; i++) {
    const line = lines[i];
    const text = line.trim();

    // 前置脚本 `< {% … %}`：到含 `%}` 的那一行为止都不属于 header / body
    if (PRE_REQUEST_SCRIPT_RE.test(text)) {
      if (!text.includes('%}')) {
        for (let j = i + 1; j < endIndex && !lines[j].includes('%}'); j++) {
          i++;
        }
      }
      continue;
    }
    // 响应脚本 `> {% … %}`，可跨行
    if (HANDLER_SCRIPT_RE.test(text)) {
      let h = text;
      if (!h.includes('%}')) {
        for (let j = i + 1; j < endIndex && !h.includes('%}'); j++) {
          h += '\n' + lines[j];
          i++;
        }
      }
      handler = h.replace(/^>\s*/, '').trim();
      inBody = false;
      continue;
    }
    // 输出重定向 `>> file` / `>>! file`
    if (text.startsWith('>>')) {
      inBody = false;
      continue;
    }
    // 响应引用 `<> file`（`>` + 任意空白 + 路径是脚本文件）
    if (RESPONSE_REF_RE.test(text)) {
      responseRef = text.replace(/^<>\s*/, '').trim();
      inBody = false;
      continue;
    }
    if (HANDLER_FILE_RE.test(text)) {
      handler = text.replace(/^>\s*/, '').trim();
      inBody = false;
      continue;
    }

    // 空行：header 与 body 的分隔 — 没有任何 header 时同样算（规范 3.2：
    // body 必须用空行与请求行 / header 隔开）
    if (text === '' && !inBody) {
      inBody = true;
      continue;
    }

    // 注释（规范 2.4）与文件变量声明既不是 header 也不是正文
    if (isComment(text) || isFileVariableLine(text)) continue;

    if (inBody) {
      bodyLines.push(line);
    } else {
      // header 行: name: value
      const hMatch = line.match(/^([^:]+):\s*(.*)$/);
      if (hMatch) {
        headers.push({
          name: hMatch[1].trim(),
          value: hMatch[2].trim(),
          lineIndex: headers.length,
        });
      }
    }
  }

  // 去除 body 前后空行
  const body = bodyLines.join('\n').trim();
  // 整个 body 只有一行 `< file`：请求体来自文件
  const fileRef = body.includes('\n') ? null : BODY_FILE_REF_RE.exec(body);
  const isFileRef = fileRef != null && !fileRef[1].startsWith('{%');

  return {
    headers,
    body: isFileRef ? '' : body,
    bodyFileRef: isFileRef ? fileRef[1] : null,
    handler,
    responseRef,
  };
}

/**
 * `###` 与请求行之间允许出现的内容：空行、注释（doc tags / `@x = y` 变量）、
 * `< {% ... %}` 前置脚本。返回从 i 起可跳过的行数，0 表示不是这类内容。
 */
function preambleLineWidth(lines: string[], i: number): number {
  // 越过文件末尾必须停下 — 否则末尾的「空行」会被一直跳下去
  if (i >= lines.length) return 0;
  const text = lines[i].trim();
  if (
    text === '' ||
    (isComment(text) && !text.startsWith('###')) ||
    isFileVariableLine(text)
  ) {
    return 1;
  }
  // 前置脚本：< {% 开头，一直到含 %} 的那一行
  if (/^<\s*\{%/.test(text)) {
    let j = i;
    while (j < lines.length && !lines[j].includes('%}')) j++;
    return Math.min(j + 1, lines.length) - i;
  }
  return 0;
}

/**
 * 未命名请求（上方没有 `###`）的前置行起点：请求行之上连续的空行与注释行
 * （`# @no-redirect`、`// 说明` 等）在完整文法里属于这个请求，执行时要一起带上。
 * 向上遇到 `###`、其它内容或文件开头为止。
 */
function preambleStart(lines: string[], reqLineIndex: number): number {
  let i = reqLineIndex - 1;
  while (i >= 0) {
    const text = lines[i].trim();
    const isSeparator = text.startsWith('###');
    if (isSeparator) break;
    if (text !== '' && !isComment(text) && !isFileVariableLine(text)) break;
    i--;
  }
  return i + 1;
}

/**
 * 将 .http 源码按 `###` 分隔符拆分为请求块。
 */
export function splitRequests(source: string): Block[] {
  // CRLF 文件去掉行尾的 \r：否则 `header: value` 的正则匹配不上（`.` 吃不掉 \r，
  // `$` 又只匹配串尾），整块解析不出任何 header / body。
  const lines = source.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  const blocks: Block[] = [];

  let i = 0;
  while (i < lines.length) {
    // Skip blank lines, non-separator comments and `@name = value` declarations
    const top = lines[i].trim();
    if (!top.startsWith('###') && (top === '' || isComment(top) || isFileVariableLine(top))) {
      i++;
      continue;
    }

    // `###` separator — consume it and capture the name
    let name: string | null = null;
    let startLine = i;
    let reqLineIndex = i;
    if (lines[i].startsWith('###')) {
      const comment = lines[i].slice(3).trim();
      name = comment || null;
      i++;
      // 分隔符与请求行之间的空行 / 注释 / 前置脚本都跳过 —
      // 只跳空行的话，带 `# @no-redirect` 的请求会被当成匿名块，名字就丢了
      for (let w = preambleLineWidth(lines, i); w > 0; i += w, w = preambleLineWidth(lines, i));
      reqLineIndex = i;
    }

    // Now we expect a request line (method + target)
    const line = lines[i] ?? '';
    const match = METHOD_RE.exec(line);
    let method: string;
    let target: string;
    if (match) {
      method = match[1].toUpperCase();
      target = match[2];
    } else if (/^\s*https?:\/\//i.test(line)) {
      // URL without method — default to GET
      method = 'GET';
      target = line.trim();
    } else {
      // Not a request line — skip to next ###
      if (i < lines.length) i++;
      continue;
    }

    // 请求行的续行（规范 3.2.1.3 / 4.2.1）：缩进的非空行依次拼到 target 上，
    // 首尾空白不算，续行里的注释行跳过
    let contentStart = i + 1;
    while (contentStart < lines.length && /^\s+\S/.test(lines[contentStart])) {
      const continuation = lines[contentStart].trim();
      if (!isComment(continuation)) target += continuation;
      contentStart++;
    }

    // Find end of this block: next ### or end of file
    let endLine = lines.length;
    for (let j = contentStart; j < lines.length; j++) {
      if (lines[j].startsWith('###')) {
        endLine = j;
        break;
      }
    }

    const blockBody = parseBlockBody(lines, contentStart, endLine);

    blocks.push({
      name,
      startLine: name ? startLine : reqLineIndex,
      // 有 `###` 时从分隔符起切；未命名请求把上方紧邻的注释 / 指令一并带上
      sourceStartLine: name ? startLine : preambleStart(lines, reqLineIndex),
      endLine,
      method,
      target,
      headers: blockBody.headers,
      body: blockBody.body,
      bodyFileRef: blockBody.bodyFileRef,
      handler: blockBody.handler,
      responseRef: blockBody.responseRef,
    });
    i = endLine;
  }

  return blocks;
}

/**
 * 将 block 的表单数据序列化回 .http 文本。
 */
export function serializeBlock(
  block: Pick<Block, 'method' | 'target' | 'headers' | 'body' | 'handler' | 'responseRef'> &
    Partial<Pick<Block, 'bodyFileRef'>>,
): string {
  const lines: string[] = [];

  // 请求行
  lines.push(`${block.method} ${block.target}`);

  // headers
  for (const h of block.headers) {
    lines.push(`${h.name}: ${h.value}`);
  }

  // body（来自文件时写成 `< file`）
  if (block.body) {
    lines.push('');
    lines.push(block.body);
  } else if (block.bodyFileRef) {
    lines.push('');
    lines.push(`< ${block.bodyFileRef}`);
  }

  // handler
  if (block.handler) {
    if (block.handler.startsWith('{%')) {
      lines.push(`> ${block.handler}`);
    } else {
      lines.push(`> ${block.handler}`);
    }
  }

  // response ref
  if (block.responseRef) {
    lines.push(`<> ${block.responseRef}`);
  }

  return lines.join('\n');
}

/**
 * 将编辑后的 block 数据写回源码的指定位置。
 */
export function applyBlockEdit(source: string, block: Block, edits: Partial<Pick<Block, 'method' | 'target' | 'headers' | 'body'>>): string {
  const updatedBlock: Block = { ...block, ...edits };
  const serialized = serializeBlock(updatedBlock);

  const lines = source.split('\n');
  // block.startLine points to the ### separator (for named blocks) or the request line (for unnamed)
  // The actual request line (METHOD /target) is after the separator for named blocks
  const reqLine = block.name
    ? block.startLine + 1 // skip ### line
    : block.startLine;
  const endLine = block.endLine;

  // Preserve everything before the request line (including ### separator)
  const before = lines.slice(0, reqLine);
  // Preserve everything after the block
  const after = lines.slice(endLine);

  // Also skip blank line between separator and request line for named blocks
  // (splitRequests already handles this, so before[] may end with '' after ###)
  // We keep it as-is — the serializer doesn't add blank lines after ###

  const newLines = [...before, serialized, ...after];
  return newLines.join('\n');
}

/**
 * 在文本中查找所有 `{{var}}` 引用。
 */
export function findVariables(text: string): VarRef[] {
  const refs: VarRef[] = [];
  const re = /\{\{\s*([\w.-]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    refs.push({
      name: m[1],
      from: m.index,
      to: m.index + m[0].length,
    });
  }
  return refs;
}
