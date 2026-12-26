import { describe, it, expect } from 'vitest';
import { looksLikeCurl, curlToHttp, shellSplit, composeCurlPasteInsertion } from './curl-to-http';
import { splitRequests } from '../parse';

const EXAMPLE_CURL = [
  'curl --url `https://ug.baidu.com/mcp/pc/pcsearch` \\',
  "  -H 'Accept: */*' \\",
  "  -H 'Accept-Language: zh-CN,zh;q=0.5' \\",
  "  -H 'Cache-Control: no-cache' \\",
  "  -H 'Connection: keep-alive' \\",
  "  -H 'Content-Type: application/json' \\",
  "  -b 'H_WISE_SIDS=63147_65592; BAIDUID=8ADDAD45ACC86E0C37E4CA4627D3B520:FG=1' \\",
  "  -H 'Origin: https://www.baidu.com' \\",
  "  -H 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/152.0.0.0' \\",
  "  -H 'sec-ch-ua: \"Chromium\";v=\"152\", \"Brave\";v=\"152\"' \\",
  `  --data-raw '{"invoke_info":{"pos_1":[{}],"pos_2":[{}],"pos_3":[{}]}}'`,
].join('\n');

describe('looksLikeCurl', () => {
  it('识别 curl 命令', () => {
    expect(looksLikeCurl(EXAMPLE_CURL)).toBe(true);
    expect(looksLikeCurl("curl 'https://example.com/api'")).toBe(true);
    expect(looksLikeCurl('  curl -X GET http://example.com')).toBe(true);
  });

  it('不误判普通文本', () => {
    expect(looksLikeCurl('GET http://example.com')).toBe(false);
    expect(looksLikeCurl('# curl 使用说明')).toBe(false);
    expect(looksLikeCurl('curling iron')).toBe(false);
    expect(looksLikeCurl('')).toBe(false);
  });
});

describe('shellSplit', () => {
  it('处理引号与转义', () => {
    expect(shellSplit(`a 'b c' "d \\"e" f\\ g`)).toEqual(['a', 'b c', 'd "e', 'f g']);
    expect(shellSplit(`curl -H 'a: "b"' x`)).toEqual(['curl', '-H', 'a: "b"', 'x']);
  });
});

describe('curlToHttp', () => {
  it('转换需求示例：头部注释 + POST + 请求头 + Cookie + body', () => {
    const out = curlToHttp(EXAMPLE_CURL);
    const lines = out.split('\n');

    // 原始 curl 每行转为 # 注释
    expect(lines[0]).toBe('# curl --url `https://ug.baidu.com/mcp/pc/pcsearch` \\');
    expect(lines[1]).toBe("#   -H 'Accept: */*' \\");

    // 注释与请求之间有空行
    const blankIdx = lines.findIndex((l) => l === '');
    expect(blankIdx).toBeGreaterThan(1);
    // 有 body 时 header 与 body 之间有空行（spec §3.2）
    expect(lines[lines.length - 2]).toBe('');

    // 无 -X 且有 --data-raw → POST；URL 去除了反引号
    expect(lines[blankIdx + 1]).toBe('POST https://ug.baidu.com/mcp/pc/pcsearch');

    expect(out).toContain('Accept: */*');
    expect(out).toContain('Content-Type: application/json');
    expect(out).toContain('sec-ch-ua: "Chromium";v="152", "Brave";v="152"');
    expect(out).toContain('Cookie: H_WISE_SIDS=63147_65592; BAIDUID=8ADDAD45ACC86E0C37E4CA4627D3B520:FG=1');
    expect(out.endsWith('{"invoke_info":{"pos_1":[{}],"pos_2":[{}],"pos_3":[{}]}}')).toBe(true);
  });

  it('无 body 时默认 GET，无 Cookie/空 body', () => {
    const out = curlToHttp("curl 'https://example.com/api?a=1'");
    const lines = out.split('\n');
    const blankIdx = lines.findIndex((l) => l === '');
    expect(lines[blankIdx + 1]).toBe('GET https://example.com/api?a=1');
    expect(lines.slice(blankIdx + 1)).toHaveLength(1);
  });

  it('显式 -X 优先，-H 原样保留', () => {
    const out = curlToHttp(`curl -X DELETE https://example.com/x -H 'X-Token: abc'`);
    expect(out).toContain('DELETE https://example.com/x');
    expect(out).toContain('X-Token: abc');
  });

  it('多个 -d 以 & 连接（curl 语义）', () => {
    const out = curlToHttp(`curl https://example.com -d a=1 -d b=2`);
    expect(out).toContain('POST https://example.com');
    expect(out.endsWith('a=1&b=2')).toBe(true);
  });

  it('-u 转为 Basic Authorization', () => {
    const out = curlToHttp(`curl -u user:pass https://example.com`);
    expect(out).toContain(`Authorization: Basic ${btoa('user:pass')}`);
  });

  it('无法提取 URL 时仅保留注释', () => {
    const out = curlToHttp('curl -s -v');
    expect(out).toBe('# curl -s -v');
  });

  it('URL 引号内混入换行（折行粘贴）时请求行仍为单行', () => {
    // 回归：粘贴来源的 curl 常在 --url 值内夹带换行，
    // 曾导致 "POST" 与 URL 被拆成两行
    const out = curlToHttp(`curl --url '\`https://ug.baidu.com/mcp/pc/pcsearch\`\n' \\\n  -H 'Accept: */*' \\\n  --data-raw '{"a":1}'`);
    const lines = out.split('\n');
    const reqIdx = lines.findIndex((l) => l === '') + 1;
    expect(lines[reqIdx]).toBe('POST https://ug.baidu.com/mcp/pc/pcsearch');
    expect(lines[reqIdx + 1]).toBe('Accept: */*');
  });

  it('URL 开始引号后紧跟换行时仍能提取', () => {
    const out = curlToHttp(`curl --url '\nhttps://example.com/api'`);
    const lines = out.split('\n');
    const reqIdx = lines.findIndex((l) => l === '') + 1;
    expect(lines[reqIdx]).toBe('GET https://example.com/api');
  });

  it('header 值内混入换行时压平为单行', () => {
    const out = curlToHttp(`curl https://example.com -H 'X-A:\n1'`);
    expect(out).toContain('X-A:1');
    expect(out.split('\n').some((l) => l === 'X-A:')).toBe(false);
  });

  it('cmd 格式（Chrome "Copy as cURL (cmd)"）：^ 续行 + 双引号 + \\" 转义', () => {
    const cmd = [
      'curl "https://example.com/api" ^',
      '  -H "accept: application/json" ^',
      '  -H "content-type: application/json" ^',
      '  --data-raw "{\\"key\\":\\"value\\"}" ^',
      '  --compressed',
    ].join('\n');
    const out = curlToHttp(cmd);
    expect(out).toContain('POST https://example.com/api');
    expect(out).toContain('accept: application/json');
    expect(out).toContain('content-type: application/json');
    expect(out.endsWith('{"key":"value"}')).toBe(true);
  });

  it('powershell 格式（Chrome "Copy as cURL (powershell)"）：` 续行 + 双引号', () => {
    const ps = [
      'curl "https://example.com/api" `',
      '  -H "accept: application/json" `',
      '  -X "PUT" `',
      '  --data-raw "{\\"a\\":1}" `',
      '  --compressed',
    ].join('\n');
    const out = curlToHttp(ps);
    expect(out).toContain('PUT https://example.com/api');
    expect(out).toContain('accept: application/json');
    expect(out.endsWith('{"a":1}')).toBe(true);
  });

  it('powershell 双引号内 `" 转义亦可解析', () => {
    const ps = [
      'curl "https://example.com/api" `',
      '  --data-raw "{`"a`":1}"',
    ].join('\n');
    const out = curlToHttp(ps);
    expect(out.endsWith('{"a":1}')).toBe(true);
  });

  it('cmd 单行（无续行）也能转换', () => {
    const out = curlToHttp('curl "https://example.com/x" -H "X-A: 1"');
    expect(out).toContain('GET https://example.com/x');
    expect(out).toContain('X-A: 1');
  });

  it('curl.exe 前缀（Windows）可识别', () => {
    expect(looksLikeCurl('curl.exe "https://example.com"')).toBe(true);
    const out = curlToHttp('curl.exe "https://example.com"');
    expect(out).toContain('GET https://example.com');
  });
});

describe('composeCurlPasteInsertion', () => {
  const block = '# curl x\n\nGET http://x';

  it('空文档：直接插入块', () => {
    expect(composeCurlPasteInsertion('', '', block)).toBe(block);
  });

  it('已有内容（行首）：自动补 ### 分隔符', () => {
    expect(composeCurlPasteInsertion('GET http://a\n', '', block)).toBe('###\n' + block);
  });

  it('已有内容（行中）：先换行再补分隔符', () => {
    expect(composeCurlPasteInsertion('GET http://a', '', block)).toBe('\n###\n' + block);
  });

  it('光标紧跟 ### 分隔行之后：附加到该分隔符，不重复添加', () => {
    expect(composeCurlPasteInsertion('### 名称\n', '', block)).toBe(block);
    expect(composeCurlPasteInsertion('###\n', '', block)).toBe(block);
  });

  it('光标在 ### 行尾（无换行）：换行后附加到该分隔符', () => {
    expect(composeCurlPasteInsertion('###', '', block)).toBe('\n' + block);
  });

  it('后面有内容时补换行', () => {
    expect(composeCurlPasteInsertion('', '### Next\nGET http://b', block)).toBe(block + '\n');
  });
});

describe('curlToHttp — 文件请求体与表单上传', () => {
  // 回归：以前 `-d @file` 的 `@` 被当成正文，`-F` 被整个丢弃
  it('-d @file → `< file` 请求体', () => {
    const out = curlToHttp("curl -X POST 'http://example.com/api/add' -d @./input.json");
    const lines = out.split('\n');
    expect(lines).toContain('POST http://example.com/api/add');
    expect(lines[lines.length - 2]).toBe('');
    expect(lines[lines.length - 1]).toBe('< ./input.json');
  });

  it('-d @- 是标准输入，不是文件', () => {
    const out = curlToHttp('curl http://example.com -d @-');
    expect(out).not.toContain('< -');
    expect(out.endsWith('@-')).toBe(true);
  });

  it('-F 生成 multipart/form-data 请求体', () => {
    const out = curlToHttp([
      "curl 'http://example.com/api/upload' \\",
      "  -H 'Accept: */*' \\",
      "  -F 'text=hello' \\",
      "  -F 'file_to_send=@./input.txt;type=text/plain' \\",
      "  -F 'note=<./notes.txt'",
    ].join('\n'));
    const lines = out.split('\n');
    expect(lines).toContain('POST http://example.com/api/upload');
    expect(lines).toContain('Accept: */*');
    expect(lines).toContain('Content-Type: multipart/form-data; boundary=WebAppBoundary');
    expect(out).toContain('--WebAppBoundary\nContent-Disposition: form-data; name="text"\n\nhello\n');
    expect(out).toContain(
      'Content-Disposition: form-data; name="file_to_send"; filename="input.txt"\nContent-Type: text/plain\n\n< ./input.txt\n',
    );
    expect(out).toContain('Content-Disposition: form-data; name="note"\n\n< ./notes.txt\n');
    expect(out.trimEnd().endsWith('--WebAppBoundary--')).toBe(true);
    // 结果必须能被请求块解析器认出来
    const blocks = splitRequests(out);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].method).toBe('POST');
    expect(blocks[0].body).toContain('--WebAppBoundary');
    expect(blocks[0].bodyFileRef).toBeNull();
  });

  it('-F 自带的 Content-Type 被生成的 boundary 取代', () => {
    const out = curlToHttp(
      "curl 'http://example.com/u' -H 'Content-Type: multipart/form-data; boundary=from-curl' -F 'a=1'",
    );
    // 头部的 `#` 注释保留原命令，只看生成的请求行
    const request = out.split('\n').filter((l) => !l.startsWith('#'));
    expect(request).toContain('Content-Type: multipart/form-data; boundary=WebAppBoundary');
    expect(request.filter((l) => l.toLowerCase().startsWith('content-type'))).toHaveLength(1);
  });
});


describe('-k / --insecure', () => {
  it('转成 @insecure 标签：贴着请求行，执行时跳过证书校验', () => {
    const out = curlToHttp('curl -k -X POST "https://36.213.149.121:28088/api" -H "Content-Type: application/json" -d @body.json');
    expect(out).toContain('# @insecure');
    expect(out.indexOf('# @insecure')).toBeLessThan(out.indexOf('POST https://'));
    // 文件引用本身照常转换
    expect(out).toContain('< body.json');
    expect(out).toContain('POST https://36.213.149.121:28088/api');
  });

  it('没有 -k 时不产生 @insecure', () => {
    const out = curlToHttp('curl -X POST https://example.com/api -d @body.json');
    expect(out).not.toContain('@insecure');
  });
});
