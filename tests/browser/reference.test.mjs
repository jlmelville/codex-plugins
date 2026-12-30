import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture, read } from './fixtures.mjs';

for (const [name, ext, header, location] of [
  ['rmd-editor', 'Rmd', '## Model\n```{r fit}', 'R chunk fit'],
  ['web-editor', 'html', '<h2>Model</h2>\n<a href="#">Index</a>', 'Model'],
  ['notebook-editor', 'ipynb', '## Model\n', 'Model']
]) {
  test(name + ' quotes a selection or the current line without touching the file', async (t) => {
    const { path, original } = fixture(t, ext);
    const { page, errors, requests } = await browserPage(t);
    const body = 'first π\nsecond <b>\n';
    let source = header + '\n' + body + (ext === 'Rmd' ? '```' : 'last');
    let identity = '';
    if (ext === 'ipynb') {
      const book = JSON.parse(original);
      book.cells[1].source = source;
      source = JSON.stringify(book);
      identity = ' · Cell 2 · id=equation';
    }
    writeFileSync(path, source);
    const ui = await open(t, page, name, path);
    await ui.locator('#review').click();
    await ui.locator('#checkpoint').click();
    await ui.locator('#compact').uncheck();
    const field = ui.locator('main .cm-content').nth(ext === 'ipynb' ? 1 : 0);
    await field.press('ControlOrMeta+Home');
    await field.press('ArrowDown');
    await field.press('ArrowDown');
    await field.press('Shift+ArrowDown');
    await field.press('Shift+ArrowDown');
    await ui.locator('#showChanges').click();
    await page.keyboard.press('F8');
    assert.ok(await ui.locator('#changeList').isHidden());
    const button = ui.getByRole('button', { name: 'Copy reference' });
    await button.click();
    const copy = ui.getByRole('textbox', { name: 'Passage reference' });
    const prefix = 'try-me.' + ext + identity;
    assert.equal(await copy.inputValue(), prefix + ' · L3–4 · ' + location + '\n\n' + body);
    assert.ok(
      await copy.evaluate(
        (el) => el.readOnly && !el.selectionStart && el.selectionEnd === el.value.length
      )
    );
    await copy.press('Escape');
    // Use the panel shortcut to restore the editor's selection and focus.
    await page.keyboard.press('F8');
    await ui.locator('#locations').waitFor({ state: 'hidden' });
    await page.keyboard.insertText('Draft π\n');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('F8');
    await button.click();
    assert.equal(
      await copy.inputValue(),
      prefix + ' · L3 · ' + location + ' · Unsaved draft\n\nDraft π'
    );
    await ui.locator('#passage button').click();
    assert.equal(read(path), source);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  });
}
