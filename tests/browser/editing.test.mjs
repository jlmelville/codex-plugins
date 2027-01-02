import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { reloadFromReview, browserPage, fixture, read } from './fixtures.mjs';
import { trial } from './try-editor.mjs';

test('resizing the source keeps a distant selection in view', async (t) => {
  const { path } = fixture(t, 'Rmd');
  const paragraph = 'A paragraph long enough to wrap in the source pane. '.repeat(3);
  writeFileSync(
    path,
    (paragraph + '\n\n').repeat(350) + 'Selected passage\n' + paragraph.repeat(25)
  );
  const { page } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path);
  await ui.locator('#find').click();
  const field = ui.getByRole('textbox', { name: /Find in/ });
  await field.fill('Selected passage');
  await field.press('Enter');
  await ui.locator('.cm-searchMatch-selected').waitFor();
  await field.press('Escape');
  await ui.locator('#smaller').click();
  await ui.locator('#smaller').click();
  await ui.waitForFunction(() => {
    const selection = getSelection();
    if (selection.toString() !== 'Selected passage') return false;
    const text = selection.getRangeAt(0).getBoundingClientRect();
    const pane = document.querySelector('#source').getBoundingClientRect();
    return text.top >= pane.top && text.bottom <= pane.bottom;
  });
});

test('R Markdown protects mixed line endings on reload and on open', async (t) => {
  const { page, ui, path, errors } = await trial(t, { visible: false });
  const mixed = 'A\r\nB\nC\n';
  writeFileSync(path, mixed);
  await reloadFromReview(ui);
  await ui.getByText(/Mixed or unsupported line endings on disk/).waitFor();
  await ui.locator('#save').click();
  await ui.getByText(/Choose Reload & review/).waitFor();
  assert.equal(read(path), mixed);

  await page.reload();
  const reopened = page.frameLocator('iframe').first();
  await reopened.getByText(/Read only · mixed or unsupported line endings/).waitFor();
  assert.equal(
    await reopened.locator('#source .cm-content').getAttribute('contenteditable'),
    'false'
  );
  assert.ok(await reopened.locator('#save').isDisabled());
  assert.equal(read(path), mixed);
  assert.deepEqual(errors, []);
});

for (const [name, extension] of [
  ['rmd-editor', 'Rmd'],
  ['web-editor', 'html']
]) {
  test(name + ' can reset a checkpoint after Keep changed its comparison', async (t) => {
    const { path } = fixture(t, extension);
    const initial = 'Initial sentence.\n';
    writeFileSync(path, initial);
    const { page, errors } = await browserPage(t);
    const ui = await open(t, page, name, path);
    await ui.locator('#review').click();
    const mark = ui.locator('#checkpoint');
    await mark.click();
    const field = ui.locator('#source .cm-content');
    await field.press('ControlOrMeta+Home');
    await page.keyboard.insertText('Another ');
    await ui.locator('[data-action=keep]').click();
    await field.press('ControlOrMeta+a');
    await page.keyboard.insertText(initial);
    await field.press('ControlOrMeta+Home');
    assert.ok(await ui.locator('#save').isDisabled());
    const remaining = ui.locator('#remaining');
    assert.equal(await remaining.innerText(), '1 left');
    assert.ok(await mark.isEnabled());
    await mark.click();
    assert.equal(await remaining.innerText(), 'All reviewed');
    assert.equal(read(path), initial);
    assert.deepEqual(errors, []);
  });
}

test('double-clicking all six heading levels and the title jumps to the R Markdown source', async (t) => {
  const { path } = fixture(t, 'Rmd');
  // The Pandoc fixture renders the body alone. Supply the title heading Quarto would generate.
  const title = '---\ntitle: Report title\n---\n\n<header><h1>Report title</h1></header>';
  const headings = Array.from({ length: 6 }, (_, i) => '#'.repeat(i + 1) + ' Heading ' + (i + 1));
  const source = [title, ...headings].join('\n\n');
  writeFileSync(path, source);
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path, { quarto: false });
  await ui.locator('#preview').click();
  const preview = ui.childFrames()[0];
  for (const label of ['Report title', ...headings.map((line) => line.replace(/^#+ /, ''))]) {
    await preview.getByRole('heading', { name: label }).dblclick({ position: { x: 10, y: 8 } });
    await ui.locator('#source .cm-content:focus').waitFor();
    await page.keyboard.insertText('New ');
  }
  await ui.locator('#preview').click();
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  const expected = source
    .replace('title: Report', 'title: New Report')
    .replaceAll('# Heading', '# New Heading');
  assert.equal(read(path), expected);
  assert.deepEqual(errors, []);
});
