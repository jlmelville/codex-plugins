import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { open } from './desktop.mjs';
import { trial } from './try-editor.mjs';
import { fixture, read, browserPage, accessibility } from './fixtures.mjs';

function controls(ui) {
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const query = ui.getByRole('textbox', { name: /Find in/ });
  const input = ui.getByRole('textbox', { name: 'Replace with' });
  const choices = ui.getByRole('dialog').getByRole('checkbox');
  async function preview(word, text) {
    await button('Find').click();
    await query.fill(word);
    await button('Replace…').click();
    await input.fill(text);
    await button('Review all…').click();
  }
  async function save() {
    await ui.locator('#save').click();
    await ui.getByText('Saved', { exact: true }).waitFor();
  }
  return { button, query, input, choices, preview, save };
}

test('Find keeps the original selection across jumps, a literal replacement and Undo', async (t) => {
  const { page, ui, path, errors, requests } = await trial(t, { visible: false });
  const { button, query, input, choices, save } = controls(ui);
  const original = read(path);
  const passage = 'map MAP maps map2 $map$ [map](map) `map`';
  const source = ui.locator('#source .cm-content');
  await source.focus();
  await page.keyboard.insertText(passage + '\n');
  await button('Find').click();
  await query.fill(passage);
  await query.press('Enter');
  await query.press('Escape');
  await button('Find').click();
  assert.equal(await query.inputValue(), passage);
  await ui.getByLabel('In selection').check();
  await query.fill('map');
  await ui.getByLabel('Whole words').check();
  await ui.getByLabel('Match case').check();
  await query.press('Enter');
  await button('Replace…').click();
  await input.fill('\\theta$1');
  await button('Review all…').click();
  assert.equal(await choices.count(), 5);
  await page.keyboard.press('Escape');
  assert.equal(await source.locator('.cm-line').first().textContent(), passage);
  await button('Review all…').click();
  await button('Replace 5 matches').click();
  assert.equal(
    await source.locator('.cm-line').first().textContent(),
    '\\theta$1 MAP maps map2 $\\theta$1$ [\\theta$1](\\theta$1) `\\theta$1`'
  );
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await source.locator('.cm-line').first().textContent(), passage);
  assert.match(await ui.locator('#findBar output').textContent(), /(?:of 5|5 matches)$/);
  await query.fill('map2');
  await query.press('Enter');
  await button('Replace').click();
  assert.equal(read(path), original);
  await save();
  assert.equal(read(path), passage.replace('map2', '\\theta$1') + '\n' + original);
  assert.deepEqual([...errors, ...requests], []);
});

test('HTML replacement review shows folded markup as text and can exclude SVG tags', async (t) => {
  const { page, ui, path, errors, requests } = await trial(t, { visible: false, format: 'html' });
  const { button, choices, preview, save } = controls(ui);
  const original = read(path);
  await ui.locator('#source .cm-content').focus();
  await page.keyboard.insertText('\n');
  await page.setViewportSize({ width: 390, height: 720 });
  await button('Review').click();
  await ui.locator('#compare').waitFor();
  await ui.getByLabel('Changes only').check();
  await ui.locator('.cm-collapsedLines').first().waitFor();
  await preview('circle', '<em>loop</em>');
  assert.equal(await choices.count(), 5);
  assert.equal(await ui.locator('#proposals em').count(), 0);
  assert.equal(await ui.evaluate(() => document.documentElement.scrollWidth), 390);
  await accessibility(ui);
  for (const index of [2, 3, 4]) await choices.nth(index).uncheck();
  await button('Replace 2 matches').click();
  assert.equal(read(path), original);
  await save();
  assert.equal(
    read(path),
    '\n' +
      original.replace(
        'a circle. Now imagine the circle',
        'a <em>loop</em>. Now imagine the <em>loop</em>'
      )
  );
  assert.deepEqual([...errors, ...requests], []);
});

test('Notebook replacement skips locked Markdown, joins cell undo and protects a later edit', async (t) => {
  const { path, original } = fixture(t, 'ipynb');
  const { page, errors, requests } = await browserPage(t);
  const data = JSON.parse(original);
  data.cells[0].metadata.editable = false;
  data.cells[0].source = ['A locked radius'];
  data.cells[2].source.push('\n# radius');
  const before = JSON.stringify(data, null, 1);
  writeFileSync(path, before);
  const ui = await open(t, page, 'notebook-editor', path);
  const { button, preview, choices, save } = controls(ui);
  await button('Review').click();
  await ui.locator('#compare').waitFor();
  await ui.getByLabel('Changes only').check();
  const cell = (number) => ui.getByLabel('Markdown cell ' + number, { exact: true });
  assert.ok(await cell(2).isHidden());
  await preview('radius', 'distance');
  assert.equal(await choices.count(), 2);
  assert.match(await ui.locator('#replacePreview output').textContent(), /1 read-only skipped/);
  await button('Replace 2 matches').click();
  assert.ok(await cell(4).isVisible());
  assert.equal(read(path), before);
  for (const n of [2, 4]) assert.match(await cell(n).textContent(), /distance/);
  await page.keyboard.press('ControlOrMeta+z');
  for (const n of [2, 4]) assert.match(await cell(n).textContent(), /radius/);
  await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
  for (const n of [2, 4]) assert.match(await cell(n).textContent(), /distance/);
  assert.ok(await cell(4).isVisible());
  await cell(4).focus();
  await page.keyboard.insertText('later ');
  assert.match(await cell(4).textContent(), /later /);
  await cell(2).focus();
  await page.keyboard.press('ControlOrMeta+z');
  assert.match(await ui.locator('#historyNote').textContent(), /newer edits in cell 4/);
  assert.match(await cell(4).textContent(), /later /);
  assert.match(await cell(2).textContent(), /distance/);
  await button('Undo').click();
  assert.ok(await ui.locator('#historyNote').isHidden());
  assert.match(await button('Undo').getAttribute('title'), /across 2 cells/);
  await button('Undo').click();
  for (const n of [2, 4]) assert.match(await cell(n).textContent(), /radius/);
  await button('Review all…').click();
  await button('Replace 2 matches').click();
  await save();
  assert.equal(
    read(path),
    before.replace('The radius', 'The distance').replace('the radius', 'the distance')
  );
  assert.deepEqual([...errors, ...requests], []);
});
