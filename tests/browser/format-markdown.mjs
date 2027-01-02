// Explicit local integration check. Requires the installed formatter with its
// pinned tools cached offline. The ordinary browser suite needs only Pandoc.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture, read, replacePhrase } from './fixtures.mjs';

test('Format edits the newest NEWS entry directly and one Undo restores the unsaved draft', async (t) => {
  const path = join(dirname(fixture(t, 'md').path), 'NEWS.md');
  const history = '# demo 1.0.0\n\n* Preserve\n  this.\n\n* Old.\n';
  const text =
    '# demo 2.0.0\n\n## Upgrading from 1.0.0\n\n* New\n  option.\n\n* Next.\n\n' + history;
  writeFileSync(path, text);
  const { page, requests, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path);
  const format = ui.getByRole('button', { name: 'Format', exact: true });
  const source = ui.locator('#source .cm-content');
  await replacePhrase(page, ui, 'option', 'feature');
  await page.keyboard.press('Shift+ArrowLeft');
  await format.click();
  assert.equal(await ui.locator('dialog[open]').count(), 0);
  await source.getByText('* New feature.', { exact: true }).waitFor();
  assert.equal(await source.evaluate((el) => el === document.activeElement), true);
  assert.equal(await ui.evaluate(() => getSelection().toString()), 'e');
  assert.equal(read(path), text);

  // A second, no-op Format must not push a history entry.
  await format.click();
  await ui.getByText('Already formatted', { exact: true }).waitFor();
  await page.keyboard.press('ControlOrMeta+z');
  await source.getByText('  feature.', { exact: true }).waitFor();
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), text.replace('option', 'feature'));

  await format.click();
  await source.getByText('* New feature.', { exact: true }).waitFor();
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), text.replace('New\n  option.\n\n', 'New feature.\n'));
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});
