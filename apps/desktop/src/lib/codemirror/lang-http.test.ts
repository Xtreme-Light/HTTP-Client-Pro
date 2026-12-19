import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { httpLanguage } from './lang-http';
import { EXAMPLES } from '../examples';

/** 把整份文档解析一遍：语法高亮只要有一行卡住，这里就会抛错 */
const parse = (doc: string): void => {
  syntaxTree(EditorState.create({ doc, extensions: httpLanguage.extension }));
};

describe('HTTP 语法高亮', () => {
  it('内置示例都能完整解析（回归：「高级用法示例」里的 `< {%` 曾让解析器停在原地，整份文档高亮失效）', () => {
    for (const example of EXAMPLES) {
      expect(() => parse(example.content), example.title).not.toThrow();
    }
  });

  it('任何一行都不会卡住：不认识的内容逐字符前进', () => {
    const lines = [
      '< {%', '> {%', '%}', '@name', '@no-redirect', '随便写的一行', '{{没闭合', '}}', ': 没有名字',
      '<', '>', '{', '}', '>>> /tmp/out', '{% client.test("x", function () { }); %}',
    ];
    for (const line of lines) {
      // 分别放在请求行之前、之后和请求体里 — 三种位置的状态各不相同
      expect(() => parse(`### 标题\n${line}\nGET http://a.local/x\n`), line).not.toThrow();
      expect(() => parse(`### 标题\nGET http://a.local/x\n${line}\n`), line).not.toThrow();
      expect(() => parse(`### 标题\nGET http://a.local/x\n\n${line}\n`), line).not.toThrow();
    }
  });
});
