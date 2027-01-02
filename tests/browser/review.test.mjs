import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { open } from './desktop.mjs';
import { reloadFromReview, read, fixture, accessibility, browserPage } from './fixtures.mjs';

function articleVersions() {
  const paragraph = (i) => 'Section ' + i + ' contains unchanged text.\n';
  const gap = (start) => Array.from({ length: 80 }, (_, i) => paragraph(start + i)).join('');
  const removed = 'This is the deleted paragraph.\n';
  const added = 'A whole new paragraph that requires more attention than a simple typo.\n';
  const mine = '# My heading\nA small eror.\n' + gap(1) + removed + gap(81) + gap(161);
  const latest = mine
    .replace('eror.\n', 'error.\n' + added)
    .replace(removed, '')
    .replace(paragraph(161), added + paragraph(161));
  return { mine, latest, removed };
}

test('checkpoint filters navigate folded edits and an inline deletion rewrite can be undone', async (t) => {
  const { path } = fixture(t, 'Rmd');
  const { mine, latest, removed } = articleVersions();
  writeFileSync(path, mine);
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path);
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const rows = ui.locator('#changeRows button');
  await button('Review').click();
  await button('Set checkpoint').click();
  writeFileSync(path, latest);
  await reloadFromReview(ui);
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  await button('Outline').click();
  await button('Change list').click();
  assert.equal(await ui.locator('#compare').inputValue(), 'checkpoint');
  assert.equal(await rows.count(), 3);
  assert.ok(await ui.locator('#locations').isHidden());
  // The typo and its adjacent addition share one navigation row.
  assert.match(await rows.first().innerText(), /Words 1 → 13/);
  assert.match(await rows.last().innerText(), /12 words/);
  await ui.getByLabel('Changes only').check();
  await button('Added 1').click();
  await page.keyboard.press('F7');
  assert.match(await ui.locator('#changeRows [aria-current]').innerText(), /A whole new/);
  await button('Deleted 1').click();
  await button('Previous').click();
  assert.match(await ui.locator('#changeRows [aria-current]').innerText(), /deleted paragraph/);
  assert.equal(await ui.locator('#remaining').innerText(), '3 left');
  const rewrite = ui
    .locator('.cm-chunkButtons')
    .filter({ hasText: 'Deletion' })
    .getByText('Rewrite');
  const box = ui.locator('.rewriteSlot #rewriteText .cm-content');
  await page.keyboard.press('Shift+ArrowRight');
  const selected = () => ui.evaluate(() => getSelection().toString());
  assert.equal(await selected(), 'S');
  await rewrite.click();
  assert.equal(await box.innerText(), removed.trim());
  await box.press('ControlOrMeta+a');
  await page.keyboard.insertText('Discard me');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await box.innerText(), removed.trim());
  await page.keyboard.press('Escape');
  assert.equal(await ui.locator('#remaining').innerText(), '3 left');
  assert.ok(await ui.locator('#source .cm-content:focus').count());
  assert.equal(await selected(), 'S');
  await rewrite.click();
  assert.equal(await box.innerText(), removed.trim());
  await box.press('ControlOrMeta+a');
  await page.keyboard.insertText('My replacement.');
  await page.keyboard.press('ControlOrMeta+Enter');
  await ui.getByText('My replacement.', { exact: true }).first().waitFor();
  assert.equal(await rows.count(), 0);
  assert.ok(await button('Next').isDisabled());
  assert.equal(await ui.locator('#remaining').innerText(), '2 left');
  await button('Undo').click();
  assert.equal(await rows.count(), 1);
  assert.equal(await ui.locator('#remaining').innerText(), '3 left');
  assert.equal(read(path), latest);
  await accessibility(ui);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('notebook list follows folded cells and keeps a rewrite inside one Markdown cell', async (t) => {
  const { path, original } = fixture(t, 'ipynb');
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'notebook-editor', path);
  const button = (name) => ui.getByRole('button', { name, exact: true });
  await button('Review').click();
  await button('Set checkpoint').click();
  const updated = original
    .replace('winds around', 'turns around')
    .replace('## Spacing', '## Spacing and distance');
  writeFileSync(path, updated);
  await button('Reload & review').click();
  await ui.locator('#remaining').filter({ hasText: '2 left' }).waitFor();
  await ui.getByLabel('Changes only').check();
  await button('Change list').click();
  const row = ui.locator('#changeRows button').filter({ hasText: 'Cell 4' });
  assert.match(await row.innerText(), /distance/);
  await row.click();
  await page.keyboard.press('Shift+F7');
  assert.match(await ui.locator('#changeRows [aria-current]').innerText(), /Cell 1/);
  await page.setViewportSize({ width: 390, height: 780 });
  await button('Added 1').click();
  await row.click();
  const cell = ui.locator('article[data-cell="4"]');
  await cell.getByText('Rewrite', { exact: true }).click();
  const box = cell.locator('#rewriteText .cm-content');
  await box.press('ControlOrMeta+a');
  await page.keyboard.insertText('between turns');
  await accessibility(ui);
  assert.equal(await ui.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.keyboard.press('ControlOrMeta+s');
  assert.equal(read(path), updated);
  await button('Keep rewrite').click();
  assert.ok(await cell.isHidden());
  assert.ok(await button('Next').isDisabled());
  await button('Undo').click();
  assert.match(await row.innerText(), /distance/);
  await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), updated.replace('and distance', 'between turns'));
  assert.deepEqual([...errors, ...requests], []);
});
