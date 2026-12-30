import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture, read } from './fixtures.mjs';
import { trial } from './try-editor.mjs';

test('Preview and Refresh refuse unseen changes and retain the last good render', async (t) => {
  const { path } = fixture(t, 'Rmd');
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path, { quarto: false });
  const progress = ui.locator('#progress');
  const preview = ui.childFrames()[0];
  writeFileSync(path, 'Other text.\r\n');
  await ui.locator('#preview').click();
  await ui.getByText(/changed on disk/).waitFor();
  assert.ok(await ui.locator('#pane iframe').isHidden());
  await ui.locator('#reload').click();
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  await ui.locator('#refresh').click();
  await preview.getByText('Other text.').waitFor();
  writeFileSync(path, 'Newer text.\n');
  await ui.locator('#refresh').click();
  await ui.getByText(/changed on disk/).waitFor();
  assert.match(await progress.innerText(), /paused/);
  assert.equal((await preview.locator('main').innerText()).trim(), 'Other text.');
  assert.deepEqual(errors, []);
});

test('a second writer after Save cannot change the source rendered by Preview', async (t) => {
  const { path } = fixture(t, 'Rmd');
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path, { quarto: false });
  await page.evaluate(() => {
    const relay = window.relay;
    window.relay = async (method, params) => {
      const result = await relay(method, params);
      if (method === 'openai/resources/write') {
        await relay(method, { ...params, ifMatch: result.etag, text: 'External edit' });
      }
      return result;
    };
  });
  await ui.locator('#source .cm-content').press('x');
  await ui.locator('#preview').click();
  await ui.getByText(/changed on disk/).waitFor();
  assert.ok(await ui.locator('#pane iframe').isHidden());
  assert.deepEqual(errors, []);
});

test('bare carriage returns keep the exact saved preview without a spurious draft', async (t) => {
  const { page, path, errors } = await trial(t, { visible: false });
  const original = 'One.\r\rTwo.\r';
  writeFileSync(path, original);
  await page.reload();
  const ui = page.frameLocator('iframe').first();
  const button = ui.locator('#preview');
  await ui.locator('#source .cm-content').waitFor();
  assert.equal((await button.innerText()).trim(), 'Preview');
  await button.click();
  await ui.locator('#progress').filter({ hasText: 'Up to date' }).waitFor({ timeout: 50000 });
  assert.equal(read(path), original);
  assert.deepEqual(errors, []);
});
