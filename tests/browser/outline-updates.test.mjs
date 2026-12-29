import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture } from './fixtures.mjs';

// The installed R Markdown script exposes CodeMirror in the editor frame.
/* global cm */
test('Outline keeps unchanged rows and follows the clicked occurrence through pending edits', async (t) => {
  const { path } = fixture(t, 'Rmd');
  writeFileSync(path, '## Repeat\n\nBody.\n\n## Repeat\n\nMore text.');
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path);
  await ui.locator('#outline').click();

  // Dispatch in the same turn so clicks always beat the delayed refresh.
  const result = await ui.evaluate(async () => {
    const list = document.querySelector('#destinations');
    const view = cm.view.EditorView.findFromDOM(document.querySelector('#source .cm-content'));
    const insert = (from, text) => view.dispatch({ changes: { from, insert: text } });
    const first = list.firstElementChild;
    let scrolls = 0;
    first.scrollIntoView = () => scrolls++;
    insert(view.state.doc.length, '!');
    await Promise.resolve();
    const unchanged = list.firstElementChild === first && scrolls === 0;

    const last = list.lastElementChild;
    insert(0, '## Repeat\n\n');
    insert(0, 'Paragraph.\n\n');
    last.click();
    const clicked = view.state.selection.main.head;
    const expected = view.state.doc.toString().lastIndexOf('Repeat');

    insert(0, '## Fresh\n\n');
    const filter = document.querySelector('#filterOutline');
    filter.value = 'fresh';
    filter.dispatchEvent(new Event('input'));
    filter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    return { unchanged, clicked, expected, filtered: view.state.selection.main.head };
  });
  assert.ok(result.unchanged);
  assert.equal(result.clicked, result.expected);
  assert.equal(result.filtered, 3);
  assert.deepEqual(errors, []);
});

test('a multi-cell notebook reload refreshes Find and Outline once apiece', async (t) => {
  const { path, original } = fixture(t, 'ipynb');
  const book = JSON.parse(original);
  const markdown = book.cells.filter((cell) => cell.cell_type === 'markdown');
  for (const [i, cell] of markdown.entries()) cell.source = '# Before ' + i + '\n\nMatch';
  writeFileSync(path, JSON.stringify(book));
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'notebook-editor', path);
  await ui.locator('#find').click();
  await ui.locator('#query').fill('Match');
  await ui
    .locator('#findBar output')
    .filter({ hasText: '1 of ' + markdown.length })
    .waitFor();
  await ui.locator('#outline').click();
  await ui.evaluate(() => {
    window.counts = [0, 0];
    for (const [i, selector] of ['#findBar output', '#destinations'].entries()) {
      const observer = new MutationObserver((records) => (window.counts[i] += records.length));
      observer.observe(document.querySelector(selector), { childList: true });
    }
  });
  for (const [i, cell] of markdown.entries()) cell.source = '# After ' + i + (i ? '' : '\n\nMatch');
  writeFileSync(path, JSON.stringify(book));
  await ui.locator('#reload').click();
  await ui
    .locator('#findBar output')
    .filter({ hasText: /^1 match$/ })
    .waitFor();
  const rows = ui.locator('#destinations [role=option]').filter({ hasText: 'After' });
  await rows.first().waitFor();
  assert.equal(await rows.count(), markdown.length);
  assert.deepEqual(await ui.evaluate(() => window.counts), [1, 1]);
  assert.deepEqual(errors, []);
});
