import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture, read, replacePhrase } from './fixtures.mjs';

async function setup(t) {
  const { path, original } = fixture(t, 'ipynb');
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'notebook-editor', path);
  const click = (id) => ui.locator('#' + id).click();
  const list = ui.locator('#cells .entry');
  const select = async (...indices) => {
    for (const [i, index] of indices.entries())
      await list
        .nth(index)
        .locator('.number')
        .click({ modifiers: i ? ['ControlOrMeta'] : [] });
  };
  t.after(() => {
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  });
  return { page, ui, path, original, click, select, list };
}

test('stage mixed cells, move a plot, insert prose and keep editor indices after saving', async (t) => {
  const { page, ui, path, original, click, select, list } = await setup(t);
  const old = JSON.parse(original).cells;
  await click('preview');
  await ui.locator('#rendered .plot').waitFor();
  await replacePhrase(page, ui, 'winds around', 'travels around');
  await click('review');
  await ui.locator('#remaining').waitFor();
  await click('outline');
  await click('organize');
  await select(0, 2);
  await page.keyboard.press('c');
  await select(3);
  await page.keyboard.press('v');
  assert.equal(await list.count(), 6);
  await select(2);
  await page.keyboard.press('x');
  assert.ok(await ui.locator('#save').isDisabled());
  await select(0);
  await page.keyboard.press('Shift+v');
  await page.keyboard.press('z');
  assert.ok(await list.first().locator('.cm-content').isVisible());
  await click('redoCells');
  await select(0);
  await page.keyboard.press('b');
  await ui.locator('[aria-label="Markdown cell 2"]:focus').waitFor();
  await page.keyboard.insertText('### New text');
  await ui.locator('#rendered h3').filter({ hasText: 'New text' }).waitFor();
  assert.equal(await ui.locator('#rendered img').count(), 2);
  assert.equal(read(path), original);
  await click('save');
  await ui.locator('#organizer').waitFor({ state: 'hidden' });
  await ui.locator('#rendered h3').filter({ hasText: 'New text' }).waitFor();
  await ui.locator('#previewInfo').filter({ hasText: '2 stored plots' }).waitFor();
  const saved = JSON.parse(read(path)).cells;
  assert.deepEqual(saved[0], old[2]);
  assert.deepEqual(saved[6], { ...old[2], id: saved[6].id });
  assert.deepEqual(saved[5], { ...saved[2], id: saved[5].id });
  assert.equal(new Set(saved.map((c) => c.id)).size, 7);
  assert.match(saved[2].source.join(''), /travels around/);
  assert.deepEqual(
    await ui.locator('#rendered img').evaluateAll((images) => images.map((img) => img.alt)),
    ['Stored plot from cell 1', 'Stored plot from cell 7']
  );
  await ui.locator('[aria-label="Markdown cell 3"]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await click('save');
  await ui.getByText('Saved', { exact: true }).waitFor();
  const revised = JSON.parse(read(path)).cells;
  assert.deepEqual(revised[2].source, old[0].source);
  assert.deepEqual(revised[5], saved[5]);
  await click('outline');
  assert.match(await ui.locator('#destinations').innerText(), /New text/);
  await click('review');
  await ui.locator('#remaining').waitFor();
});

test('cancel or an external edit never commits a pending cut or a stale layout', async (t) => {
  const { page, ui, path, original, click, select } = await setup(t);
  await click('organize');
  await select(2);
  await ui.locator('.current [data-action=cut]').click();
  await click('cancelCells');
  assert.equal(read(path), original);
  await click('organize');
  await ui.locator('.current [data-action=addMarkdown]').click();
  await ui.locator('.current .cm-content').fill('Preserve this draft');
  await page.keyboard.press('F8');
  assert.equal(await ui.locator('#outline').getAttribute('aria-expanded'), 'false');
  writeFileSync(path, original + '\n');
  await click('save');
  await ui.locator('#alert').filter({ hasText: 'changed on disk' }).waitFor();
  assert.equal(read(path), original + '\n');
  assert.equal(await ui.locator('.current .cm-content').textContent(), 'Preserve this draft');
  await click('cancelCells');
  assert.ok(await ui.locator('#outline').isEnabled());
  await click('reload');
  await ui.locator('#organize:enabled').waitFor();
  await click('organize');
  await ui.locator('.current [data-action=addMarkdown]').click();
  await ui.locator('.current .cm-content').fill('Fresh draft');
  await click('save');
  await ui.locator('#organizer').waitFor({ state: 'hidden' });
  assert.equal(JSON.parse(read(path)).cells[1].source, 'Fresh draft');
  assert.ok(read(path).endsWith('\n\n'));
});

test('a notebook without prose accepts its first Markdown cell and preserves protected raw cells', async (t) => {
  const { path, original } = fixture(t, 'ipynb');
  const book = JSON.parse(original);
  const raw = { cell_type: 'raw', metadata: { deletable: false }, id: 'raw', source: ['literal'] };
  book.cells = [raw, book.cells[2]];
  writeFileSync(path, JSON.stringify(book));
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'notebook-editor', path);
  await ui.locator('#organize').click();
  assert.ok(await ui.locator('.current [data-action=cut]').isDisabled());
  await ui.locator('.current [data-action=copy]').click();
  await ui.locator('.current [data-action=pasteAfter]').click();
  await ui.locator('.number').first().click();
  await ui.locator('.current [data-action=insertBefore]').click();
  await ui.locator('#save').click();
  const first = ui.locator('[aria-label="Markdown cell 1"]:focus');
  await first.waitFor();
  await page.keyboard.insertText('Introduction');
  await page.keyboard.press('ControlOrMeta+s');
  await ui.getByText('Saved', { exact: true }).waitFor();
  const rows = JSON.parse(read(path)).cells;
  assert.equal(rows[0].source, 'Introduction');
  assert.deepEqual(rows[1], raw);
  assert.notEqual(rows[2].id, raw.id);
  assert.deepEqual(rows[2], { ...raw, id: rows[2].id });
  assert.deepEqual(rows[3], book.cells[1]);
  assert.deepEqual(errors, []);
});

test('Escape selects a cell, Enter edits it and a pasted copy has independent prose', async (t) => {
  const { page, ui, path, original, list } = await setup(t);
  const body = list.first().locator('.cm-content');
  await body.focus();
  await page.keyboard.type('xcv');
  assert.equal(await ui.locator('#organizer').isVisible(), false);
  await page.keyboard.press('Escape');
  await list.first().locator('.number:focus').waitFor();
  await page.keyboard.press('c');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('v');
  await page.keyboard.press('Enter');
  await list.nth(2).locator('.cm-content:focus').waitFor();
  await page.keyboard.type('copy: xcv');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+ArrowUp');
  assert.equal(await ui.locator('.entry.chosen').count(), 2);
  assert.equal(read(path), original);
  await page.keyboard.press('ControlOrMeta+s');
  await ui.locator('#organizer').waitFor({ state: 'hidden' });
  const rows = JSON.parse(read(path)).cells;
  assert.equal(rows.length, 5);
  assert.match(rows[0].source.join(''), /^xcv/);
  assert.match(rows[2].source.join(''), /^copy: xcvxcv/);
  assert.notEqual(rows[2].id, rows[0].id);
});
