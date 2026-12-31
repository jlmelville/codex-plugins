// Explicit local integration test. Requires the editor's offline pkgdown toolchain.
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startServer } from './browser/desktop.mjs';

test('pkgdown reuses only the initialized site and notices style edits', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pkgdown-test-'));
  const articles = join(root, 'vignettes/articles');
  const file = join(articles, 'example.Rmd');
  const css = join(root, 'pkgdown/extra.css');
  const temp = join(root, 'temp');
  const previous = process.env.TMPDIR;
  t.after(() => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(articles, { recursive: true });
  mkdirSync(join(root, 'pkgdown'));
  mkdirSync(temp);
  writeFileSync(
    join(root, 'DESCRIPTION'),
    [
      'Package: sample',
      'Version: 1.0.0',
      'Title: Sample',
      'Authors@R: person("Pat", "Example", email = "pat@example.org", role = c("aut", "cre"))',
      'Description: A preview fixture.',
      'License: MIT',
      ''
    ].join('\n')
  );
  writeFileSync(join(root, '_pkgdown.yml'), 'template:\n  bootstrap: 5\n');
  writeFileSync(css, 'p { color: #123456; }');
  process.env.TMPDIR = temp;
  const plugin = await startServer(t, 'rmd-editor', file);
  async function render(number) {
    const expected = '---\ntitle: Example\n---\n\nResult `r ' + number + ' + 1`.\n';
    writeFileSync(file, expected);
    const result = await plugin.call({ name: 'preview_rmd', arguments: { expected } });
    assert.ok(!result.isError, result.content?.[0]?.text);
    const html = result._meta.html;
    assert.ok(html.includes('Result ' + (number + 1) + '.'));
    return html;
  }

  assert.match(await render(10), /#123456/);
  const cache = readdirSync(temp).find((name) => name.startsWith('rmd-theme.'));
  const key = join(temp, cache, 'key');
  utimesSync(key, 1, 1);
  assert.match(await render(20), /#123456/);
  assert.equal(statSync(key).mtimeMs, 1000, 'the second save reused the theme');

  writeFileSync(css, 'p { color: #654321; }');
  const updated = await render(30);
  assert.match(updated, /#654321/);
  assert.doesNotMatch(updated, /#123456/);
});
