import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { open } from './desktop.mjs';
import { read, fixture, accessibility, browserPage, checkConflict } from './fixtures.mjs';

for (const [name, ext, phrase] of [
  ['notebook-editor', 'ipynb', 'winds around'],
  ['rmd-editor', 'Rmd', 'first map']
]) {
  test(
    name + ' edits the draft, reviews the change and protects external edits',
    { timeout: 90000 },
    async (t) => {
      const { path, original } = fixture(t, ext);
      const { page, requests, errors } = await browserPage(t);
      const ui = await open(t, page, name, path);
      const button = (label) => ui.getByRole('button', { name: label, exact: true });
      await button('Find').click();
      const field = ui.getByRole('textbox', { name: /Find in/ });
      await field.fill(phrase);
      await field.press('Enter');
      await ui.locator('.cm-searchMatch-selected').first().waitFor();
      await field.press('Escape');
      await page.keyboard.insertText('edited words');
      assert.equal(read(path), original);
      await button('Review').click();
      const comparison = ui.locator('#compare');
      await comparison.waitFor();
      assert.match((await comparison.innerText()).trim(), /^Git · [a-f0-9]{8}$/);
      // A resolved cell may fold away as soon as the rewrite is kept.
      await ui.getByLabel('Changes only').uncheck();
      await button('Rewrite').click();
      const box = ui.locator('#rewriteText .cm-content');
      await box.press('ControlOrMeta+a');
      await page.keyboard.insertText('temporary');
      await button('Keep rewrite').click();
      await ui
        .locator('main .cm-content')
        .getByText(/temporary/)
        .first()
        .waitFor();
      await button('Undo').click();
      await button('Review').click();
      await ui.locator('#reviewBar').waitFor({ state: 'hidden' });
      const draft = await ui.locator('main .cm-content').first().innerText();
      assert.match(draft, /edited words/);
      await checkPreview(t, ui, ext, path, original);
      const expected = original.replace(phrase, 'edited words');
      assert.equal(read(path), expected);
      await accessibility(ui);
      await checkConflict(ui, page, path, original);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, []);
    }
  );
}

async function save(ui, button) {
  await button.click();
  await ui.waitForFunction(() => document.querySelector('#status').textContent !== 'Saving…');
  assert.equal(await ui.locator('#status').textContent(), 'Saved');
}

async function checkPreview(t, ui, ext, path, original) {
  if (ext === 'Rmd') {
    await save(ui, ui.getByRole('button', { name: 'Save & Preview', exact: true }));
    const preview = ui.childFrames()[0];
    await preview
      .getByText(/edited words/)
      .first()
      .waitFor({ timeout: 50000 });
    await preview.locator('math').first().waitFor();
    assert.equal(await preview.locator('script,iframe').count(), 0);
  } else {
    await ui.locator('#preview').click();
    const info = ui.locator('#previewInfo');
    await info.filter({ hasText: /Live|paused/ }).waitFor();
    assert.match(await info.innerText(), /^Live/, await ui.locator('#previewError').textContent());
    const first = ui.locator('#rendered section').first();
    await first.waitFor();
    const paragraph = first.locator('p').first();
    assert.match(await first.innerText(), /edited words/);
    const block = await paragraph.evaluate((p) => p.closest('[data-pos]')?.localName);
    assert.ok(['p', 'div'].includes(block), 'Preview lost the paragraph source position');
    t.diagnostic('Pandoc paragraph source position on <' + block + '>');
    await ui.locator('#rendered math').first().waitFor();
    await ui
      .locator('#rendered img')
      .first()
      .evaluate((img) => img.decode());
    assert.equal(read(path), original);
    await save(ui, ui.locator('#save'));
  }
}
