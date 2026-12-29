import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture } from './fixtures.mjs';

test('notebook preview retries smaller batches in order and keeps stored errors inert', async (t) => {
  const { path, original } = fixture(t, 'ipynb');
  const book = JSON.parse(original);
  const code = book.cells.find((c) => c.cell_type === 'code');
  code.outputs = [
    { output_type: 'stream', name: 'stdout', text: 'Starting\n' },
    {
      output_type: 'error',
      ename: 'ValueError',
      evalue: '\x1b[31m<em>bad input</em>\x1b[0m',
      traceback: []
    }
  ];
  const expected = Array.from({ length: 19 }, (_, i) => 'Passage ' + (i + 1));
  book.cells = expected.map((source, i) => ({
    cell_type: 'markdown',
    id: String(i),
    source,
    metadata: {}
  }));
  book.cells.push(code);
  writeFileSync(path, JSON.stringify(book));
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'notebook-editor', path);

  // Ask the real UI to shrink a batch without constructing megabytes of DOM.
  await page.evaluate(() => {
    const relay = window.relay;
    window.sizes = [];
    window.relay = async (method, params) => {
      if (params?.name === 'preview_notebook') {
        const { includeOutputs, sources, revision } = params.arguments;
        window.sizes.push([includeOutputs, sources.length]);
        if (sources.length > 5) return { _meta: { revision, split: true } };
      }
      return relay(method, params);
    };
  });
  await ui.locator('#preview').click();
  await ui.getByText('Live', { exact: true }).waitFor();
  const sizes = await page.evaluate(() => window.sizes);
  assert.ok(sizes.some(([, size]) => size > 5 && size < expected.length));
  assert.deepEqual(
    sizes.filter(([outputs]) => outputs),
    [[true, 0]]
  );
  const text = await ui.locator('#rendered section').allTextContents();
  assert.deepEqual(
    text.map((s) => s.trim()),
    expected
  );
  const output = ui.locator('#rendered details pre');
  assert.equal(await output.textContent(), 'Starting\nValueError: <em>bad input</em>');
  assert.equal(await output.locator('em').count(), 0);
  assert.deepEqual(errors, []);
});
