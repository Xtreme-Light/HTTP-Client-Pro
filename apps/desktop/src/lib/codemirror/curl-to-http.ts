/**
 * curl 命令 → spec(.http) 请求格式转换。
 *
 * 粘贴检测 + 转换：转换结果中原始 curl 内容以 `#` 行注释形式置于头部（spec §2.4），
 * 其后为空行 + 请求行 + 请求头（+ 空行 + 消息体），符合 spec §3.2 语法。
 */

/** 带值选项（下一个 token 为其参数，解析时消费） */
const OPTIONS_WITH_VALUE = new Set([
  '--url', '-X', '--request', '-H', '--header', '-b', '--cookie',
  '-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode',
  '-A', '--user-agent', '-e', '--referer', '-u', '--user',
  '-c', '--cookie-jar', '-o', '--output', '-x', '--proxy',
  '--connect-timeout', '-m', '--max-time', '--retry', '-T', '--upload-file',
  '-F', '--form', '-w', '--write-out', '-E', '--cert', '--key', '--cacert',
  '-U', '--proxy-user', '-C', '--continue-at', '--max-filesize', '-K', '--config',
]);

/** 请求体选项 */
const DATA_OPTIONS = new Set([
  '-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode',
]);

/** 判断文本是否像一个 curl 命令 */
export function looksLikeCurl(text: string): boolean {
  const t = text.trim();
  if (!/^curl(\.exe)?(\s|$)/i.test(t)) return false;
  return /(?:^|[\s'"`])(--url\b|--header\b|--request\b|--data|-H\b|-X\b|-d\b|-b\b|https?:\/\/)/.test(t);
}

/**
 * 拼接换行续行标记 — 支持 Chrome "Copy as cURL" 的三种方言：
 * - bash:       行尾 `\`
 * - cmd:        行尾 `^`
 * - powershell: 行尾 `` ` ``
 *
 * 仅识别引号外的续行标记，避免误拼引号字符串内的换行；
 * 双引号内的 PowerShell 转义 `` `" `` 统一转为 `\"`（交由 shellSplit 处理）。
 */
export function joinContinuations(input: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      out += ch;
      continue;
    }
    if (inDouble) {
      if (ch === '\\' && i + 1 < input.length) {
        // 保留 \" \\ 等转义序列，交由 shellSplit 处理
        out += ch + input[++i];
        continue;
      }
      if (ch === '`' && input[i + 1] === '"') {
        out += '\\"';
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      out += ch;
      continue;
    }
    if (ch === "'") { inSingle = true; out += ch; continue; }
    if (ch === '"') { inDouble = true; out += ch; continue; }
    if (ch === '\\' || ch === '^' || ch === '`') {
      // 续行标记：其后（可含行尾空白）紧跟换行
      const m = /^[ \t]*\n/.exec(input.slice(i + 1));
      if (m) {
        i += m[0].length;
        out += ' ';
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/**
 * 简化版 shell 分词：支持单引号、双引号（含 \" \\ 转义）与反斜杠转义，
 * 按空白切分。不展开变量。
 */
export function shellSplit(input: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let has = false; // 当前 token 是否有内容（含空串引号 ''）
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      else cur += ch;
    } else if (inDouble) {
      if (ch === '"') inDouble = false;
      else if (ch === '\\' && (input[i + 1] === '"' || input[i + 1] === '\\')) cur += input[++i];
      else cur += ch;
    } else if (ch === "'") {
      inSingle = true;
      has = true;
    } else if (ch === '"') {
      inDouble = true;
      has = true;
    } else if (ch === '\\' && i + 1 < input.length) {
      cur += input[++i];
      has = true;
    } else if (/\s/.test(ch)) {
      if (has) {
        tokens.push(cur);
        cur = '';
        has = false;
      }
    } else {
      cur += ch;
      has = true;
    }
  }
  if (has) tokens.push(cur);
  return tokens;
}

/**
 * 去除值中混入的换行（粘贴来源的 curl 常有折行：引号内换行、续行残留等）。
 * 请求行与请求头按 spec §3.2 必须是单行，换行会把请求结构打散
 * （典型症状：METHOD 与 URL 被拆成两行）。
 */
function stripNewlines(s: string): string {
  return s.replace(/[\r\n]+/g, '').trim();
}

/** `-F` 的一个表单字段 */
interface FormPart {
  name: string;
  /** 字面量字段值（`name=value`） */
  value?: string;
  /** `name=@file` — 作为文件上传（带 filename） */
  file?: string;
  /** 上传文件名；缺省用文件路径的最后一段 */
  filename?: string;
  /** 文件部分的 Content-Type（`;type=…`） */
  type?: string;
  /** `name=<file` — 文件内容作为普通字段值，不带 filename */
  contentsFromFile?: boolean;
}

interface ParsedCurl {
  url: string;
  method?: string;
  headers: string[];
  bodyParts: string[];
  /** `@file` 形式的数据段（只有一个数据段时转成 `< file`） */
  dataFiles: string[];
  formParts: FormPart[];
  /** `-k` / `--insecure`：跳过证书校验（暂不支持，输出提示注释） */
  insecure?: boolean;
}

/**
 * 解析一个 `-F` 参数值：`name=value`、`name=@file`、`name=<file`，
 * 文件部分可带 `;type=…` / `;filename=…`。
 */
function parseFormValue(spec: string): FormPart | null {
  const eq = spec.indexOf('=');
  if (eq <= 0) return null;
  const part: FormPart = { name: spec.slice(0, eq) };
  let rest = spec.slice(eq + 1);
  const stripQuotes = (v: string) => v.replace(/^"(.*)"$/s, '$1');
  if (rest.startsWith('@') || rest.startsWith('<')) {
    part.contentsFromFile = rest.startsWith('<');
    rest = rest.slice(1);
    const [path, ...directives] = rest.split(';');
    for (const directive of directives) {
      const [key, ...value] = directive.split('=');
      if (key.toLowerCase() === 'type') part.type = value.join('=');
      else if (key.toLowerCase() === 'filename') part.filename = value.join('=');
    }
    part.file = path;
    if (!part.contentsFromFile && !part.filename) {
      part.filename = path.split(/[\\/]/).pop() || path;
    }
  } else {
    // 字面量值里的 `;` 是内容的一部分，不当指令解析
    part.value = stripQuotes(rest);
  }
  return part;
}

/** 生成的 multipart 请求体的 boundary */
const FORM_BOUNDARY = 'WebAppBoundary';

/** 把 `-F` 字段渲染成 .http 的 multipart 请求体（规范 3.2.3.1） */
function renderFormBody(parts: FormPart[]): string[] {
  const lines: string[] = [];
  for (const part of parts) {
    const disposition = ['form-data', `name="${part.name}"`];
    if (!part.contentsFromFile && part.filename) disposition.push(`filename="${part.filename}"`);
    lines.push(`--${FORM_BOUNDARY}`, `Content-Disposition: ${disposition.join('; ')}`);
    if (part.type) lines.push(`Content-Type: ${part.type}`);
    lines.push('', part.value ?? `< ${part.file}`);
  }
  lines.push(`--${FORM_BOUNDARY}--`);
  return lines;
}

function parseCurl(tokens: string[]): ParsedCurl {
  const parsed: ParsedCurl = { url: '', headers: [], bodyParts: [], dataFiles: [], formParts: [] };
  let cookie = '';
  let user = '';

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    const nextValue = () => tokens[++i] ?? '';
    if (tok === '--url') {
      parsed.url = stripNewlines(nextValue());
    } else if (tok === '-X' || tok === '--request') {
      const m = stripNewlines(nextValue()).split(/\s+/)[0];
      if (m) parsed.method = m.toUpperCase();
    } else if (tok === '-H' || tok === '--header') {
      const h = stripNewlines(nextValue());
      if (h.includes(':')) parsed.headers.push(h);
    } else if (tok === '-b' || tok === '--cookie') {
      cookie = stripNewlines(nextValue());
    } else if (tok === '-A' || tok === '--user-agent') {
      parsed.headers.push(`User-Agent: ${stripNewlines(nextValue())}`);
    } else if (tok === '-e' || tok === '--referer') {
      parsed.headers.push(`Referer: ${stripNewlines(nextValue())}`);
    } else if (tok === '-u' || tok === '--user') {
      user = stripNewlines(nextValue());
    } else if (DATA_OPTIONS.has(tok)) {
      const value = nextValue();
      // curl 语义：`@file` 从文件读取请求体（`@-` 是标准输入，不是文件）
      if (value.startsWith('@') && value.length > 1 && value !== '@-') {
        parsed.dataFiles.push(value.slice(1));
      } else {
        // body 允许保留换行（spec 消息体可为多行）
        parsed.bodyParts.push(value);
      }
    } else if (tok === '-F' || tok === '--form') {
      const part = parseFormValue(nextValue());
      if (part) parsed.formParts.push(part);
    } else if (tok === '-I' || tok === '--head') {
      parsed.method ??= 'HEAD';
    } else if (tok === '-k' || tok === '--insecure') {
      parsed.insecure = true;
    } else if (OPTIONS_WITH_VALUE.has(tok)) {
      nextValue(); // 已知的其他带值选项 — 忽略其参数
    } else if (tok.startsWith('-')) {
      // 未知选项 — 忽略（布尔标志或未知选项）
    } else if (!parsed.url) {
      parsed.url = stripNewlines(tok); // 裸 URL 位置参数
    }
  }

  if (cookie) parsed.headers.push(`Cookie: ${cookie}`);
  if (user) {
    try {
      parsed.headers.push(`Authorization: Basic ${btoa(user)}`);
    } catch {
      // 非 Latin-1 凭据无法 base64 编码 — 跳过
    }
  }
  // 去除 URL 外围的引号或反斜杠转义残留的反引号
  parsed.url = parsed.url.replace(/^["'`]+|["'`]+$/g, '');
  return parsed;
}

/**
 * 将 curl 命令转换为 spec 请求块文本（不含 ### 分隔符，由调用方按上下文决定）。
 * 输出结构：
 * ```
 * # <原始 curl 第 1 行>
 * # <原始 curl 第 2 行>
 * ...
 * <空行>
 * METHOD URL
 * Header: value
 * ...
 * <空行（仅有 body 时）>
 * <body | `< file` | multipart/form-data（来自 -F）>
 * ```
 */
export function curlToHttp(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  // 原始内容逐行转为 # 注释（spec §2.4）
  const comment = normalized
    .trimEnd()
    .split('\n')
    .map((l) => `# ${l.trimEnd()}`.trimEnd())
    .join('\n');

  // 拼接续行（bash `\` / cmd `^` / powershell `` ` ``）后分词
  const tokens = shellSplit(joinContinuations(normalized));
  if (tokens.length === 0 || !/^curl(\.exe)?$/i.test(tokens[0])) return comment;

  const parsed = parseCurl(tokens);
  if (!parsed.url) return comment; // 无法提取 URL — 仅保留注释

  const hasBody = parsed.formParts.length > 0 || parsed.bodyParts.length > 0 || parsed.dataFiles.length > 0;
  const method = parsed.method ?? (hasBody ? 'POST' : 'GET');
  const lines: string[] = [comment, ''];
  // `-k` / `--insecure` → `# @insecure` 标签：执行时跳过证书校验（spec 扩展）。
  // 标签要贴着请求行，与示例文件里 `# @no-redirect` 的写法一致。
  if (parsed.insecure) {
    lines.push('# @insecure');
  }

  if (parsed.formParts.length > 0) {
    // -F：multipart/form-data，boundary 由这里决定（curl 也是运行时生成的）
    const headers = parsed.headers.filter((h) => !/^content-type\s*:/i.test(h));
    lines.push(
      `${method} ${parsed.url}`,
      ...headers,
      `Content-Type: multipart/form-data; boundary=${FORM_BOUNDARY}`,
      '',
      ...renderFormBody(parsed.formParts),
    );
    return lines.join('\n');
  }

  lines.push(`${method} ${parsed.url}`, ...parsed.headers);
  // 只有一个数据段且来自文件 → 规范 3.2.3 的 `< file`
  if (parsed.dataFiles.length === 1 && parsed.bodyParts.length === 0) {
    lines.push('', `< ${parsed.dataFiles[0]}`);
  } else if (parsed.bodyParts.length > 0 || parsed.dataFiles.length > 0) {
    lines.push('');
    // curl 语义：多个 -d 以 & 连接（与文件混合时无法用 `< file` 表达，保留原样）
    lines.push([...parsed.bodyParts, ...parsed.dataFiles.map((f) => `@${f}`)].join('&'));
  }
  return lines.join('\n');
}

/**
 * 按粘贴位置上下文计算最终插入文本：
 * - 光标前已有内容且最后一非空行不是 `###` 分隔行时，自动补 `###` 分隔符（spec §2.5/§3.1），
 *   避免转换出的请求与已有块合并；
 * - 光标后仍有内容时补换行，避免与后续内容粘连。
 *
 * @param before 光标前的文档文本
 * @param after  光标（选区）后的文档文本
 * @param block  curlToHttp 生成的请求块
 */
export function composeCurlPasteInsertion(before: string, after: string, block: string): string {
  const lastNonEmpty = before.split('\n').reverse().find((l) => l.trim() !== '') ?? '';
  let prefix = '';
  if (lastNonEmpty.startsWith('###')) {
    // 紧跟 ### 分隔行 — 附加到该分隔符（必要时先换行），不重复添加
    prefix = before.endsWith('\n') ? '' : '\n';
  } else if (before.trim() !== '') {
    prefix = before.endsWith('\n') ? '###\n' : '\n###\n';
  }
  const suffix = after.trim() !== '' ? '\n' : '';
  return prefix + block + suffix;
}
