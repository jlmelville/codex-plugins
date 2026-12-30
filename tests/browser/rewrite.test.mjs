import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture, read } from './fixtures.mjs';

for (const [name, ext] of [
  ['rmd-editor', 'Rmd'],
  ['web-editor', 'html'],
  ['notebook-editor', 'ipynb']
]) {
  test(
    name + ' Rewrite shows literal source and accepts a shortcut outside composition',
    async (t) => {
      // An untracked file uses its opening text as the comparison.
      const path = fixture(t, ext).path.replace('try-me.', 'draft.');
      const before = '<b>Original</b>';
      const initial =
        ext === 'ipynb'
          ? JSON.stringify({
              nbformat: 4,
              nbformat_minor: 5,
              metadata: {},
              cells: [{ cell_type: 'markdown', id: 'one', metadata: {}, source: before }]
            })
          : before;
      writeFileSync(path, initial);
      const { page, errors } = await browserPage(t);
      const ui = await open(t, page, name, path);
      const source = ui.locator('main .cm-content');
      await source.press('ControlOrMeta+a');
      await page.keyboard.insertText('Draft');
      await ui.locator('#review').click();
      await ui.locator('#compact').uncheck();
      const rewrite = ui.locator('[data-action=rewrite]');
      await rewrite.click();
      const original = ui.locator('.rewriteSlot #rewriteOriginal');
      assert.equal(await original.innerText(), 'Original\n' + before);
      assert.equal(await original.locator('b').count(), 0);
      const box = ui.locator('#rewriteText .cm-content');
      await box.press('Escape');
      await ui.locator('#rewriteText .cm-editor').waitFor({ state: 'detached' });
      await rewrite.click();
      assert.equal(await box.innerText(), 'Draft');
      await box.press('ControlOrMeta+a');
      await page.keyboard.insertText('   ');
      assert.ok(await ui.locator('#applyRewrite').isDisabled());
      await box.press('ControlOrMeta+Enter');
      assert.ok(await box.isVisible());
      await box.press('ControlOrMeta+z');
      assert.equal(await box.innerText(), 'Draft');
      await box.press('ControlOrMeta+a');
      await page.keyboard.insertText('Revised');
      await box.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true });
      assert.ok(await box.isVisible());
      await box.press(ext === 'html' ? 'Meta+Enter' : 'Control+Enter');
      await ui.locator('#rewrite').waitFor({ state: 'hidden' });
      assert.equal(await source.innerText(), 'Revised');
      await ui.locator('#undo').click();
      await ui.locator('#review').click();
      assert.equal(await source.innerText(), 'Draft');
      assert.equal(read(path), initial);
      assert.deepEqual(errors, []);
    }
  );
}
