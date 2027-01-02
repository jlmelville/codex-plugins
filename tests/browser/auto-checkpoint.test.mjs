import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { reloadFromReview, browserPage, fixture, read, replacePhrase } from './fixtures.mjs';

test('Before reload isolates each external edit from saved prose, Git and a manual checkpoint', async (t) => {
  const { path, original } = fixture(t, 'Rmd');
  const mine = original.replace('Testing the editor', 'My own title');
  writeFileSync(path, mine);
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path);
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const compare = ui.locator('#compare');
  const remaining = () => ui.locator('#remaining').innerText();
  const more = button('More review actions');
  await more.press('Enter');
  await ui.locator('#reload:focus').waitFor();
  await page.keyboard.press('Escape');
  await ui.locator('#reviewMore:focus').waitFor();
  assert.ok(await ui.locator('#reload').isHidden());

  await reloadFromReview(ui);
  await ui.getByText('No new version found').waitFor();
  assert.equal(await compare.locator('option').count(), 1);

  const first = mine.replace('first map', 'first plot');
  writeFileSync(path, first);
  await reloadFromReview(ui);
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  assert.equal(await compare.locator('option:checked').innerText(), 'Before reload');
  assert.equal(await remaining(), '1 left');
  await button('Keep').click();
  assert.equal(await remaining(), 'All reviewed');
  await compare.selectOption('file');
  assert.equal(await remaining(), '2 left');

  await button('Set checkpoint').click();
  await replacePhrase(page, ui, 'Try changing', 'Change');
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  const saved = first.replace('Try changing', 'Change');
  assert.equal(read(path), saved);

  const second = saved + '\nA new suggestion.\n';
  writeFileSync(path, second);
  await reloadFromReview(ui);
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  assert.equal(await compare.inputValue(), 'checkpoint');
  assert.equal(await remaining(), '2 left');
  assert.equal(await compare.locator('option').count(), 3);
  await compare.selectOption({ label: 'Before reload' });
  assert.equal(await remaining(), '1 left');
  await button('Remove addition').click();
  assert.equal(read(path), second);
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), saved);
  assert.ok(await ui.locator('#pane').isHidden());
  assert.deepEqual(errors, []);
});
