import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { startServer } from './desktop.mjs';

test('only local, in-site presentation files are returned to the selected HTML tab', async (t) => {
  const plugin = await startServer(t, 'web-editor');
  assert.equal(plugin.entry.title, 'Web Page Editor');
  assert.deepEqual(plugin.entry._meta['openai/ui'].entrypoints, [
    { type: 'file', extensions: ['.html', '.htm'] }
  ]);
  for (const tool of plugin.tools) assert.deepEqual(tool._meta.ui.visibility, ['app']);
  const assets = (args, path) => plugin.call({ name: 'page_assets', arguments: args }, path);
  const dir = mkdtempSync(join(tmpdir(), 'web-boundary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'site');
  mkdirSync(join(root, 'nested'), { recursive: true });
  const path = join(root, 'nested/page.html');
  writeFileSync(path, '<p>Article</p>');
  writeFileSync(join(root, '.nojekyll'), '');
  writeFileSync(join(root, 'font.woff2'), 'example');
  writeFileSync(join(root, 'style.css'), 'body { color: teal }');
  writeFileSync(join(dir, 'outside.css'), 'private');
  writeFileSync(join(root, '.private.css'), 'private');
  writeFileSync(join(root, 'page.js'), 'private');
  symlinkSync(join(dir, 'outside.css'), join(root, 'link.css'));
  const refs = [
    { url: '../style.css?v=2' },
    { url: 'font.woff2', sheet: '../style.css' },
    ...[
      '../../outside.css',
      '%2E%2E/%2e%2e/outside.css',
      '../link.css',
      '../.private.css',
      '../page.js',
      'https://example.invalid/a.css',
      '//example.invalid/a.css',
      'file:///etc/passwd'
    ].map((url) => ({ url }))
  ];
  const result = await assets({ refs }, path);
  assert.deepEqual(result.content, []);
  const [css, font, ...rejected] = result._meta.items;
  assert.equal(css.value, 'body { color: teal }');
  assert.equal(font.value, 'data:font/woff2;base64,ZXhhbXBsZQ==');
  assert.deepEqual(rejected, Array(refs.length - 2).fill(null));
  for (const [args, selected] of [
    [{ refs }, undefined],
    [{ refs }, 'relative.html'],
    [{ refs }, path + '.txt'],
    [{ refs, path }, path],
    [{ refs: [{ url: 'x', path }] }, path]
  ]) {
    assert.equal((await assets(args, selected)).isError, true);
  }
});
