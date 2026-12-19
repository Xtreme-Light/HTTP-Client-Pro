import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import FileTreeNode from './FileTreeNode.vue';
import type { FileEntry } from '../stores/workspace';

/** 两层目录结构：docs/sub/deep.http + docs/note.http */
const dirCache = new Map<string, FileEntry[]>([
  ['/ws/docs', [
    { name: 'sub', path: '/ws/docs/sub', isDir: true },
    { name: 'note.http', path: '/ws/docs/note.http', isDir: false },
  ]],
  ['/ws/docs/sub', [
    { name: 'deep.http', path: '/ws/docs/sub/deep.http', isDir: false },
  ]],
]);

function mountTree(expanded: string[]) {
  return mount(FileTreeNode, {
    props: {
      entry: { name: 'docs', path: '/ws/docs', isDir: true },
      expandedDirs: new Set(expanded),
      dirCache,
    },
  });
}

describe('FileTreeNode nested events', () => {
  it('forwards file-click from a nested file', async () => {
    const wrapper = mountTree(['/ws/docs']);
    const nodes = wrapper.findAll('.tree-node');
    expect(nodes).toHaveLength(3); // docs / sub / note.http

    await nodes[2].trigger('click');
    const emitted = wrapper.emitted('file-click');
    expect(emitted).toHaveLength(1);
    expect((emitted![0][0] as FileEntry).path).toBe('/ws/docs/note.http');
  });

  it('forwards file-click from a nested directory so it can be expanded', async () => {
    const wrapper = mountTree(['/ws/docs']);
    await wrapper.findAll('.tree-node')[1].trigger('click');

    const emitted = wrapper.emitted('file-click');
    expect(emitted).toHaveLength(1);
    const entry = emitted![0][0] as FileEntry;
    expect(entry.path).toBe('/ws/docs/sub');
    expect(entry.isDir).toBe(true);
  });

  it('renders and forwards clicks from grand-children', async () => {
    const wrapper = mountTree(['/ws/docs', '/ws/docs/sub']);
    const nodes = wrapper.findAll('.tree-node');
    expect(nodes).toHaveLength(4); // docs / sub / deep.http / note.http
    expect(wrapper.text()).toContain('deep.http');

    await nodes[2].trigger('click');
    const emitted = wrapper.emitted('file-click');
    expect((emitted![0][0] as FileEntry).path).toBe('/ws/docs/sub/deep.http');
  });

  it('forwards context-menu from a nested node, anchored at the mouse', async () => {
    const wrapper = mountTree(['/ws/docs']);
    await wrapper.findAll('.tree-node')[2].trigger('contextmenu', { clientX: 40, clientY: 60 });

    const emitted = wrapper.emitted('context-menu');
    expect(emitted).toHaveLength(1);
    expect((emitted![0][0] as FileEntry).path).toBe('/ws/docs/note.http');
    expect(emitted![0][1]).toEqual({ kind: 'point', x: 40, y: 60 });
    expect(emitted![0][2]).toBe(false);
  });
});

describe('FileTreeNode keyboard access', () => {
  it('rows are tree items with level and expanded state', () => {
    const wrapper = mountTree(['/ws/docs']);
    const nodes = wrapper.findAll('.tree-node');
    expect(nodes.map((n) => n.attributes('role'))).toEqual(['treeitem', 'treeitem', 'treeitem']);
    // docs 在第 2 层，它的子条目在第 3 层
    expect(nodes.map((n) => n.attributes('aria-level'))).toEqual(['2', '3', '3']);
    expect(nodes[0]!.attributes('aria-expanded')).toBe('true');
    // 收起的目录：aria-expanded 为 false；文件没有这个属性
    expect(mountTree([]).findAll('.tree-node')[0]!.attributes('aria-expanded')).toBe('false');
    expect(nodes[2]!.attributes('aria-expanded')).toBeUndefined();
    expect(nodes.every((n) => n.attributes('tabindex') === '0')).toBe(true);
  });

  it('Enter and Space activate; Right expands a collapsed directory, Left collapses an expanded one', async () => {
    const collapsed = mountTree([]);
    const docs = collapsed.findAll('.tree-node')[0]!;
    await docs.trigger('keydown', { key: ' ' });
    await docs.trigger('keydown', { key: 'Enter' });
    // 已收起时 ← 不重复触发
    await docs.trigger('keydown', { key: 'ArrowLeft' });
    expect(collapsed.emitted('file-click')).toHaveLength(2);

    const expanded = mountTree(['/ws/docs']);
    const row = expanded.findAll('.tree-node')[0]!;
    const right = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    row.element.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(false);
    expect(expanded.emitted('file-click')).toBeUndefined();

    const left = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
    row.element.dispatchEvent(left);
    expect(left.defaultPrevented).toBe(true);
    expect(expanded.emitted('file-click')).toHaveLength(1);
  });

  it('the context-menu key asks for a menu anchored below the row, with focus moved into it', async () => {
    const wrapper = mountTree(['/ws/docs']);
    const node = wrapper.findAll('.tree-node')[2]!;
    await node.trigger('keydown', { key: 'ContextMenu' });
    const emitted = wrapper.emitted('context-menu')!;
    expect(emitted).toHaveLength(1);
    expect(emitted[0]![1]).toMatchObject({ kind: 'below', align: 'start' });
    expect((emitted[0]![1] as { el: HTMLElement }).el).toBe(node.element);
    expect(emitted[0]![2]).toBe(true);
  });
});
