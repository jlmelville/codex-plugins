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

test('notebook preview rebuilds stored tables in order, keeps spans and leaves active content out', async (t) => {
  const { path, original } = fixture(t, 'ipynb');
  const book = JSON.parse(original);
  const result = (html, plain) => ({
    output_type: 'display_data',
    metadata: {},
    data: { 'text/html': html, 'text/plain': plain }
  });
  const log = (text) => ({ output_type: 'stream', name: 'stdout', text });
  book.cells[2].outputs = [
    log('before'),
    result(
      [
        '<style>body{background:url(https://invalid.test/background)}</style><div><table id="save">',
        '<caption>Distance &amp; rank</caption><thead><tr><th colspan="2">Summary</th></tr></thead>',
        '<tbody><tr><th scope="rowgroup" rowspan="2">Recall <small>R</small></th>',
        '<td style="color:red" onclick="throw Error()">0.980</td></tr>',
        '<tr><td>&lt;img src=x&gt;</td></tr></tbody></table></div>'
      ],
      'duplicate fallback'
    ),
    log('after'),
    result('<table><tr><td><img src="https://invalid.test/x"></td></tr></table>', 'image fallback'),
    result('<table><tr><td>incomplete', 'broken fallback'),
    result('<table><tr><td colspan="999" rowspan="999">wide</td></tr></table>', 'size fallback'),
    result('<table><tr><td>last</td></tr></table>', 'second duplicate')
  ];
  writeFileSync(path, JSON.stringify(book));
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'notebook-editor', path);
  await ui.locator('#preview').click();
  await ui.locator('#previewInfo').filter({ hasText: /^Live/ }).waitFor();
  const paper = ui.locator('#rendered');
  const tables = paper.locator('table');
  assert.equal(await tables.count(), 2);
  const table = tables.first();
  assert.equal(await table.locator('caption').textContent(), 'Distance & rank');
  assert.equal(await table.locator('thead th').getAttribute('colspan'), '2');
  assert.equal(await table.locator('th[scope=rowgroup]').getAttribute('rowspan'), '2');
  assert.deepEqual(await table.locator('td').allTextContents(), ['0.980', '<img src=x>']);
  assert.equal(await paper.locator('img, style, script, [onclick], [style], #save').count(), 0);
  await table.locator('td').first().click();
  assert.deepEqual(await paper.locator('details pre, table td').allTextContents(), [
    'before',
    '0.980',
    '<img src=x>',
    'after\nimage fallback\nbroken fallback\nsize fallback',
    'last'
  ]);
  await ui.locator('#context').check();
  await ui.getByRole('button', { name: 'Select cell 3', exact: true }).click();
  await page.keyboard.press('c');
  await page.keyboard.press('v');
  assert.equal(await tables.count(), 4);
  assert.equal(await tables.last().getAttribute('aria-label'), 'Stored table from cell 4');
  await ui.locator('#cancelCells').click();
  assert.equal(await tables.count(), 2);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('notebook shows prose before plots and keeps the reading position when they arrive', async (t) => {
  const { path, original } = fixture(t, 'ipynb');
  const book = JSON.parse(original);
  book.cells[3].source = Array.from({ length: 45 }, (_, i) => 'Paragraph ' + i + '\n\n');
  writeFileSync(path, JSON.stringify(book));
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'notebook-editor', path);
  // Hold a real output reply until the reader has scrolled past its position.
  await page.evaluate(() => {
    const relay = window.relay;
    window.relay = async (method, params) => {
      const result = await relay(method, params);
      if (params?.arguments?.includeOutputs) {
        await new Promise((resolve) => {
          window.releasePlots = resolve;
        });
      }
      return result;
    };
  });
  await ui.locator('#preview').click();
  await page.waitForFunction(() => !!window.releasePlots);
  const target = ui.locator('#rendered p').filter({ hasText: /^Paragraph 18$/ });
  const images = ui.locator('#rendered img');
  assert.equal(await images.count(), 0);
  assert.ok(await target.isVisible());
  await target.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  const top = () => target.evaluate((node) => node.getBoundingClientRect().top);
  const before = await top();
  await page.evaluate(() => window.releasePlots());
  await images.first().evaluate((image) => image.decode());
  assert.ok(Math.abs((await top()) - before) < 2);
  assert.deepEqual(errors, []);
});
