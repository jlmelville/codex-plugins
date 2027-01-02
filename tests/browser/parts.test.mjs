import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { reloadFromReview, accessibility, browserPage, fixture, read } from './fixtures.mjs';

async function article(t, before, after) {
  const { path } = fixture(t, 'Rmd');
  writeFileSync(path, before);
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path);
  writeFileSync(path, after);
  await reloadFromReview(ui);
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  const parts = ui.locator('.partList section');
  return { ui, page, errors, path, parts };
}

test('Keep just the correction and undo a decision without resolving its neighbour', async (t) => {
  const mine = 'A small eror.\nMy words.\n';
  const theirs = 'A small error.\nA new claim.\nMy words.\n';
  const { ui, errors, path, parts } = await article(t, mine, theirs);
  const split = ui.getByText('Review 2 parts');
  await split.click();
  assert.equal(await parts.first().locator('del').textContent(), 'eror.');
  assert.equal(await parts.last().locator('ins').textContent(), '\nA new claim.');
  await accessibility(ui);
  await parts.first().getByText('Keep', { exact: true }).click();
  assert.equal(await ui.locator('#remaining').innerText(), '1 left');
  await ui.locator('#undo').click();
  await split.click();
  await parts.last().getByText('Remove addition').click();
  assert.equal(await ui.locator('#remaining').innerText(), '1 left');
  await ui.locator('[data-action=keep]').click();
  assert.equal(await ui.locator('#remaining').innerText(), 'All reviewed');
  assert.equal(read(path), theirs);
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), mine.replace('eror', 'error'));
  assert.deepEqual(errors, []);
});

test('Rewrite just the conclusion after an equation and retain the other paragraphs', async (t) => {
  const mine = '# Example\n\n## Next\n';
  const added = 'First line\ncontinued.\n\n$$\nx = 1\n$$\n\nA claim.\n\n';
  const theirs = mine.replace('## Next', () => added + '## Next');
  const { ui, page, errors, path, parts } = await article(t, mine, theirs);
  await ui.getByText('Review 3 parts').click();
  assert.equal(await parts.nth(1).locator('ins').textContent(), '$$\nx = 1\n$$\n\n');
  await parts.last().getByText('Rewrite').click();
  const box = ui.locator('#rewriteText .cm-content');
  assert.equal(await box.innerText(), 'A claim.');
  await box.press('ControlOrMeta+a');
  await page.keyboard.insertText('My interpretation.');
  await page.keyboard.press('ControlOrMeta+Enter');
  await ui.getByText('Review 2 parts').waitFor();
  await ui.locator('#undo').click();
  await ui.getByText('Review 3 parts').click();
  await parts.nth(1).getByText('Remove addition').click();
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), theirs.replace('$$\nx = 1\n$$\n\n', ''));
  assert.deepEqual(errors, []);
});
