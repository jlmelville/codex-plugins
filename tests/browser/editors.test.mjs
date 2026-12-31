import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { open } from './desktop.mjs';
import { trial } from './try-editor.mjs';
import {
  read,
  fixture,
  accessibility,
  browserPage,
  checkConflict,
  replacePhrase
} from './fixtures.mjs';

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
      await replacePhrase(page, ui, phrase, 'edited words');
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

test('reloading the standalone trial reopens only the saved copy', async (t) => {
  const original = read('examples/try-me.Rmd');
  const { page, ui, path, requests, errors } = await trial(t, { visible: false });
  const source = ui.locator('main .cm-content');
  await source.press('ControlOrMeta+a');
  await page.keyboard.insertText('Saved paragraph.');
  await page.keyboard.press('ControlOrMeta+s');
  await ui.getByText('Saved', { exact: true }).waitFor();
  await page.keyboard.insertText(' Draft only.');
  await ui.getByText('Unsaved', { exact: true }).waitFor();

  await page.reload();
  const reopened = page.frameLocator('iframe').first();
  await reopened.getByText('Ready', { exact: true }).waitFor();
  const text = await reopened.locator('main .cm-content').innerText();
  assert.equal(text, 'Saved paragraph.');
  assert.equal(read(path), 'Saved paragraph.');
  assert.equal(read('examples/try-me.Rmd'), original);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test('a saved R Markdown checkpoint separates later edits from earlier Git changes', async (t) => {
  const { page, ui, path, requests, errors } = await trial(t, { visible: false });
  const original = read(path);
  const saved = original.replace('Testing the editor', 'Plotting powers');
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const compare = ui.getByRole('combobox', { name: 'Compare with' });
  const mark = button('Set checkpoint');
  const remaining = () => ui.locator('#remaining').innerText();

  await replacePhrase(page, ui, 'Testing the editor', 'Plotting powers');
  await button('Review').click();
  await mark.waitFor();
  assert.ok(await mark.isDisabled());
  await save(ui, ui.locator('#save'));
  await mark.click();
  assert.equal(await compare.inputValue(), 'checkpoint');
  assert.equal(await remaining(), 'All reviewed');
  await replacePhrase(page, ui, 'Try changing', 'Change');
  assert.equal(await remaining(), '1 left');
  await compare.selectOption('file');
  assert.equal(await remaining(), '2 left');
  await compare.selectOption('checkpoint');
  await button('Restore original').click();
  assert.equal(await remaining(), 'All reviewed');
  assert.ok(await ui.locator('#save').isDisabled());
  await button('Undo').click();
  await button('Keep').click();
  assert.equal(await remaining(), 'All reviewed');
  assert.equal(read(path), saved);

  await compare.selectOption('file');
  assert.equal(await remaining(), '2 left');
  await save(ui, ui.locator('#save'));
  assert.equal(read(path), saved.replace('Try changing', 'Change'));
  await compare.selectOption('checkpoint');
  assert.equal(await remaining(), 'All reviewed');
  await button('Undo').click();
  assert.equal(await remaining(), '1 left');
  await button('Replace checkpoint').click();
  assert.equal(await remaining(), 'All reviewed');
  assert.equal(await compare.locator('option').count(), 2);
  await compare.selectOption('file');
  assert.equal(await remaining(), '2 left');
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test(
  'reload reviews just the external edits and saves with the new version and CRLF',
  { timeout: 90000 },
  async (t) => {
    const { path, original } = fixture(t, 'Rmd');
    const mine = original.replace('Testing the editor', 'Plotting powers');
    writeFileSync(path, mine);
    const { page, errors, requests } = await browserPage(t);
    const ui = await open(t, page, 'rmd-editor', path);
    const button = (name) => ui.getByRole('button', { name, exact: true });
    const remaining = ui.locator('#remaining');
    await button('Review').click();
    await button('Set checkpoint').click();
    await button('Review').click();
    await button('Preview').click();
    await ui.locator('#progress').filter({ hasText: 'Up to date' }).waitFor({ timeout: 50000 });
    await page.evaluate(() => {
      window.renders = 0;
      window.addEventListener('message', (event) => {
        if (event.data?.params?.name === 'preview_rmd') window.renders++;
      });
    });

    const latest = (mine.replace('large.', 'larger.') + '\nNew paragraph.\n').replaceAll(
      '\n',
      '\r\n'
    );
    writeFileSync(path, latest);
    await button('Reload & review').click();
    await ui.getByText('Reloaded', { exact: true }).waitFor();
    assert.equal(await ui.locator('#compare').inputValue(), 'checkpoint');
    assert.equal(await remaining.innerText(), '2 left');
    assert.equal(read(path), latest);
    assert.ok(await ui.locator('#save').isDisabled());
    assert.match(await ui.locator('#progress').innerText(), /out of date/);

    await button('Keep').first().click();
    await button('Rewrite').click();
    await ui.locator('#rewriteText .cm-content').press('ControlOrMeta+a');
    await page.keyboard.insertText('My rewrite.');
    await button('Keep rewrite').click();
    await save(ui, ui.locator('#save'));
    const expected = latest.replace('New paragraph.', 'My rewrite.');
    assert.equal(read(path), expected);
    assert.equal(await page.evaluate(() => window.renders), 0);
    await ui.locator('#compare').selectOption('file');
    assert.equal(await remaining.innerText(), '3 left');
    await button('Refresh').click();
    await ui.locator('#progress').filter({ hasText: 'Up to date' }).waitFor({ timeout: 50000 });
    assert.equal(await page.evaluate(() => window.renders), 1);
    await ui.childFrames()[0].getByText('My rewrite.', { exact: true }).waitFor();
    writeFileSync(path, expected + 'Another external edit.\r\n');
    await button('Review').click();
    await replacePhrase(page, ui, 'My rewrite', 'Further changes');
    await ui.locator('#save').click();
    await ui.getByText(/changed on disk/).waitFor();
    assert.equal(read(path), expected + 'Another external edit.\r\n');
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  }
);

test('typing during a real reread keeps the whole draft and the old write condition', async (t) => {
  const { page, ui, path, requests, errors } = await trial(t, { visible: false });
  const original = read(path);
  await page.getByRole('button', { name: 'Add external edit' }).click();
  await page.getByText(/Edit 1 on disk/).waitFor();
  const latest = read(path);
  assert.ok(latest.startsWith(original) && latest.includes('External edit 1'));

  await holdReply(page, 'resources/read');
  const button = (name) => ui.getByRole('button', { name, exact: true });
  await button('Reload & review').click();
  await page.waitForFunction(() => window.deliver);
  await replacePhrase(page, ui, 'first map', 'draft map');
  await page.evaluate(() => window.deliver());
  await ui.getByText(/Draft kept/).waitFor();
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  assert.equal(await ui.locator('#compare').inputValue(), 'disk');
  await ui.locator('#save').click();
  assert.equal(await ui.locator('#remaining').innerText(), '2 left');
  await button('Copy draft').click();
  const field = ui.getByRole('textbox', { name: 'Draft source' });
  const selected = await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd));
  assert.equal(selected, original.replace('first map', 'draft map'));
  await button('Close').click();
  assert.equal(read(path), latest);
  await button('Undo').click();
  await button('Reload & review').click();
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  assert.equal(await ui.locator('#compare').inputValue(), 'file');
  assert.equal(await ui.locator('#compare option').count(), 1);
  assert.ok(await ui.locator('#save').isDisabled());
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

async function holdReply(page, methodToHold, toolToHold) {
  // Hold only delivery. The file read, version and conditional writes are real.
  await page.evaluate(
    ([target, tool]) => {
      const relay = window.relay;
      window.relay = async (method, params) => {
        const result = await relay(method, params);
        if (method === target && (!tool || params.name === tool)) {
          window.relay = relay;
          await new Promise((resolve) => (window.deliver = resolve));
        }
        return result;
      };
    },
    [methodToHold, toolToHold]
  );
}

for (const format of ['rmd', 'html']) {
  test(format + ' keeps the unsaved warning when a position arrives after typing', async (t) => {
    const { page, ui, path } = await trial(t, { format });
    const original = read(path);
    await holdReply(page, 'tools/call', format === 'rmd' ? 'rmd_place' : 'web_place');
    await ui.evaluate(() => location.reload());
    await page.waitForFunction(() => window.deliver);
    const source = ui.locator('#source .cm-content');
    await source.focus();
    await page.keyboard.insertText('New draft');
    await ui.getByText('Unsaved', { exact: true }).waitFor();
    await page.evaluate(() => window.deliver());
    await ui.locator('#find:enabled').waitFor();
    assert.equal(await ui.locator('#status').innerText(), 'Unsaved');
    assert.equal(read(path), original);
  });
}

async function countSavesAndPreviews(page) {
  await page.evaluate(() => {
    window.calls = [];
    window.addEventListener('message', ({ data }) => {
      if (data?.method === 'openai/resources/write') window.calls.push('save');
      if (data?.params?.name === 'preview_rmd') window.calls.push('preview');
    });
  });
  return () => page.evaluate(() => window.calls);
}

test(
  'Save & Preview reconciles a draft and an external paragraph after review',
  { timeout: 90000 },
  async (t) => {
    const { page, ui, path, requests, errors } = await trial(t, { visible: false });
    const button = (name) => ui.getByRole('button', { name, exact: true });
    const compare = ui.locator('#compare');
    const remaining = () => ui.locator('#remaining').innerText();
    await replacePhrase(page, ui, 'Testing the editor', 'Plotting powers');
    await save(ui, ui.locator('#save'));
    await button('Review').click();
    await button('Set checkpoint').click();
    await replacePhrase(page, ui, 'first map', 'first little map');
    await page.getByText('Add external edit').click();
    await page.getByText(/Edit 1 on disk/).waitFor();
    const latest = read(path);
    const calls = await countSavesAndPreviews(page);
    await button('Save & Preview').click();
    await ui.getByText(/changed on disk/).waitFor();
    assert.equal(read(path), latest);
    await button('Reload & review').click();
    await ui.getByText(/Choose which text/).waitFor();
    assert.equal(await remaining(), '2 left');
    await ui
      .locator('.cm-chunkButtons')
      .filter({ hasText: 'Draft only' })
      .getByText('Keep my text')
      .click();
    await compare.selectOption('file');
    await button('Review').click();
    await page.keyboard.press('ControlOrMeta+s');
    await compare.waitFor();
    assert.equal(await compare.inputValue(), 'disk');
    assert.equal(await remaining(), '1 left');
    await button('Use disk text').click();
    assert.equal(await remaining(), 'All reviewed');
    await button('Undo').click();
    await button('Save & Preview').click();
    assert.equal(await remaining(), '1 left');
    assert.deepEqual(await calls(), ['save']);
    assert.equal(read(path), latest);

    await button('Use disk text').click();
    await ui.getByText(/Review complete/).waitFor();
    await save(ui, button('Save & Preview'));
    const expected = latest.replace('first map', 'first little map');
    assert.equal(read(path), expected);
    assert.equal(await compare.inputValue(), 'checkpoint');
    assert.equal(await remaining(), '2 left');
    await compare.selectOption('file');
    assert.equal(await remaining(), '3 left');
    const preview = ui.childFrames()[0];
    await preview
      .getByText(/first little map/)
      .first()
      .waitFor({ timeout: 50000 });
    await preview
      .getByText(/External edit 1/)
      .first()
      .waitFor();
    assert.deepEqual(await calls(), ['save', 'save', 'preview']);
    await page.reload();
    const reopened = page.frameLocator('iframe').first();
    await reopened.getByText('Ready', { exact: true }).waitFor();
    const text = await reopened.locator('main .cm-content').innerText();
    assert.match(text, /first little map/);
    assert.match(text, /External edit 1/);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  }
);

test('a second disk edit blocks a reviewed save and typing during the retry stays unsaved', async (t) => {
  const { page, ui, path, errors, requests } = await trial(t, { visible: false });
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const saveButton = ui.locator('#save');
  await replacePhrase(page, ui, 'first map', 'draft map');
  const first = read(path) + '\nFirst external paragraph.\n';
  writeFileSync(path, first);
  await button('Reload & review').click();
  await button('Keep my text').first().click();
  await button('Use disk text').click();
  await ui.getByText(/Review complete/).waitFor();

  const latest = (first + '\nSecond external paragraph.\n').replaceAll('\n', '\r\n');
  writeFileSync(path, latest);
  await button('Save & Preview').click();
  await ui.getByText(/changed on disk/).waitFor();
  assert.equal(read(path), latest);
  assert.ok(await ui.locator('#pane').isHidden());
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  await button('Keep my text').first().click();
  await button('Use disk text').click();
  await ui.getByText(/Review complete/).waitFor();
  await button('Review').click();
  await holdReply(page, 'openai/resources/write');
  await saveButton.click();
  await page.waitForFunction(() => window.deliver);
  await replacePhrase(page, ui, 'draft map', 'later wording');
  await page.evaluate(() => window.deliver());
  await ui.getByText('Unsaved', { exact: true }).waitFor();
  const submitted = latest.replace('first map', 'draft map');
  assert.equal(read(path), submitted);
  await save(ui, saveButton);
  assert.equal(read(path), submitted.replace('draft map', 'later wording'));
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('choosing only disk text requires a fresh confirmation and never rewrites the file', async (t) => {
  const { page, ui, path, errors, requests } = await trial(t, { visible: false });
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const calls = await countSavesAndPreviews(page);
  const first = read(path).replace('first map', 'disk map');
  await replacePhrase(page, ui, 'first map', 'draft map');
  writeFileSync(path, first);
  await button('Reload & review').click();
  await button('Use disk text').click();
  const second = first.replace('disk map', 'newer map');
  writeFileSync(path, second);
  await ui.locator('#save').click();
  await ui.getByText(/changed on disk/).waitFor();
  assert.equal(read(path), second);
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  await button('Use disk text').click();
  await save(ui, ui.locator('#save'));
  assert.deepEqual(await calls(), []);
  assert.ok(await ui.locator('#save').isDisabled());
  assert.equal(read(path), second);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

// Stand in for a second application that updated its results. Draw fixed
// test data in a blank canvas. No notebook code is involved.
async function changeResults(page, path) {
  const plot = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 90;
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = 'teal';
    ctx.lineWidth = 3;
    ctx.moveTo(10, 75);
    for (const [x, y] of [
      [40, 40],
      [75, 60],
      [120, 24],
      [170, 8]
    ])
      ctx.lineTo(x, y);
    ctx.stroke();
    return canvas.toDataURL().split(',')[1];
  });
  const raw = read(path);
  const old = JSON.parse(raw).cells[2].outputs[0].data['image/png'];
  const updated = raw
    .replace(old, plot)
    .replace('import math', 'import math  # revised elsewhere')
    .replace('"execution_count": 1', '"execution_count": 17')
    .replace('"kernelspec": {', '"external": { "keep": 1.00 }, "kernelspec": {');
  writeFileSync(path, updated);
  return 'data:image/png;base64,' + plot;
}

async function notebookExternalEdit(page, number) {
  await page.getByRole('button', { name: 'Add external edit' }).click();
  await page.getByText('Edit ' + number + ' on disk', { exact: false }).waitFor();
}

async function checkStoredPlot(ui, url) {
  const plot = ui.getByRole('img', { name: 'Stored plot from cell 3' });
  await plot.waitFor();
  await plot.evaluate((image) => image.decode());
  assert.equal(await plot.getAttribute('src'), url);
}

async function checkReopenedNotebook(page, url) {
  await page.reload();
  const reopened = page.frameLocator('iframe').first();
  await reopened.getByText('Ready', { exact: true }).waitFor();
  await reopened.locator('#preview').click();
  await reopened
    .locator('#rendered')
    .getByText(/turns around/)
    .waitFor();
  await reopened
    .locator('#rendered')
    .getByText(/External edit 2/)
    .waitFor();
  await checkStoredPlot(reopened, url);
  await reopened.getByLabel('Show code').check();
  assert.match(await reopened.locator('#cells details pre').textContent(), /revised elsewhere/);
  await reopened.locator('#review').click();
  await reopened.locator('#compare').waitFor();
  assert.equal(await reopened.locator('#compare option').count(), 1);
}

test('notebook disk review saves only selected Markdown against the latest stored plot', async (t) => {
  const { page, ui, path, requests, errors } = await trial(t, {
    format: 'notebook',
    visible: false
  });
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const compare = ui.locator('#compare');
  await replacePhrase(page, ui, 'The radius grows', 'Radius increases');
  await save(ui, ui.locator('#save'));
  await button('Review').click();
  await button('Set checkpoint').click();
  await button('Preview').click();
  await ui.locator('#rendered img').waitFor();
  await replacePhrase(page, ui, 'winds around', 'turns around');
  await notebookExternalEdit(page, 1);
  const url = await changeResults(page, path);
  const first = read(path);
  await page.keyboard.press('ControlOrMeta+s');
  await ui
    .getByText(/changed on disk/)
    .first()
    .waitFor();
  assert.equal(read(path), first);
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  assert.equal(await compare.inputValue(), 'disk');
  await checkStoredPlot(ui, url);
  await ui.getByLabel('Show code').check();
  assert.match(await ui.locator('#cells details pre').textContent(), /revised elsewhere/);
  await button('Keep my text').first().click();
  await compare.selectOption('file');
  await button('Review').click();
  await ui.locator('#save').click();
  assert.equal(await compare.inputValue(), 'disk');
  assert.equal(read(path), first);
  await button('Use disk text').click();
  await ui.getByText(/Review complete/).waitFor();
  await notebookExternalEdit(page, 2);
  const latest = read(path);
  assert.match(latest, /External edit 2/);
  assert.match(latest, /"external": \{ "keep": 1.00 \}/);
  assert.equal(JSON.parse(latest).cells[2].execution_count, 17);
  await ui.locator('#save').click();
  await ui
    .getByText(/changed on disk/)
    .first()
    .waitFor();
  assert.equal(read(path), latest);
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  await button('Keep my text').first().click();
  await button('Use disk text').click();
  await save(ui, ui.locator('#save'));
  const expected = latest.replace('winds around', 'turns around');
  assert.equal(read(path), expected);
  assert.equal(await compare.inputValue(), 'checkpoint');
  assert.equal(await ui.locator('#remaining').innerText(), '2 left');
  await compare.selectOption('file');
  assert.equal(await ui.locator('#remaining').innerText(), '3 left');

  await checkReopenedNotebook(page, url);
  assert.equal(read(path), expected);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('ambiguous notebook identity and changed permissions leave all edited cells copyable', async (t) => {
  const { page, ui, path, requests, errors } = await trial(t, {
    format: 'notebook',
    visible: false
  });
  const original = read(path);
  const button = (name) => ui.getByRole('button', { name, exact: true });
  await replacePhrase(page, ui, 'winds around', 'circles');
  await replacePhrase(page, ui, 'orange dot', 'orange point');
  const reordered = JSON.parse(original);
  reordered.cells.reverse();
  const changes = [
    [JSON.stringify(reordered), /order/],
    [original.replace('"intro"', '"spacing"'), /duplicate cell IDs/],
    [original.replace('"spacing"', '"different-id"'), /Cell identity/],
    [original.replace('"metadata": {}', '"metadata": {"editable": false}'), /edit permissions/]
  ];
  for (const [disk, message] of changes) {
    writeFileSync(path, disk);
    await button('Reload & review').click();
    await ui.locator('#alert').filter({ hasText: message }).waitFor();
    await ui.locator('#reload:enabled').waitFor();
    await page.keyboard.press('ControlOrMeta+s');
    assert.ok(await ui.locator('#save').isDisabled());
    assert.equal(read(path), disk);
  }
  await button('Copy edits').click();
  const field = ui.getByRole('textbox', { name: 'Cell source' });
  const sources = JSON.parse(original).cells;
  for (const [index, word, edit] of [
    [0, 'winds around', 'circles'],
    [3, 'orange dot', 'orange point']
  ]) {
    await ui.getByLabel('Edited cell').selectOption(String(index));
    const selection = await field.evaluate((el) =>
      el.value.slice(el.selectionStart, el.selectionEnd)
    );
    assert.equal(selection, sources[index].source.join('').replace(word, edit));
  }
  await button('Close').click();
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('notebook reload keeps late typing and confirms all-disk choices before marking saved', async (t) => {
  const { page, ui, path, requests, errors } = await trial(t, {
    format: 'notebook',
    visible: false
  });
  const button = (name) => ui.getByRole('button', { name, exact: true });
  await notebookExternalEdit(page, 1);
  await button('Reload & review').click();
  await ui.locator('#compare').waitFor();
  assert.ok(await ui.locator('#save').isDisabled());
  assert.equal(await ui.locator('#remaining').innerText(), '1 left');
  await button('Review').click();
  await notebookExternalEdit(page, 2);
  await holdReply(page, 'tools/call', 'read_notebook_cells');
  await button('Reload & review').click();
  await page.waitForFunction(() => window.deliver);
  await replacePhrase(page, ui, 'winds around', 'turns around');
  await page.evaluate(() => window.deliver());
  await ui.getByText(/Draft kept/).waitFor();
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  assert.equal(await ui.locator('#remaining').innerText(), '2 left');
  await button('Use disk text').first().click();
  await button('Use disk text').click();
  await ui.getByText(/Review complete/).waitFor();
  await notebookExternalEdit(page, 3);
  const latest = read(path);
  await ui.locator('#save').click();
  await ui.getByText(/changed on disk/).waitFor();
  assert.notEqual(await ui.locator('#status').innerText(), 'Saved');
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  await button('Use disk text').click();
  await save(ui, ui.locator('#save'));
  assert.equal(read(path), latest);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

// A literal lowercase z sends key="z" even with Shift held, which CodeMirror
// can handle as another Undo on Linux. Let Chromium apply Shift to the key.
const redoShortcut = 'ControlOrMeta+Shift+KeyZ';

function outlineArticle() {
  const prose = 'A comparison of the two methods.\n\n'.repeat(50);
  return [
    '---\ntitle: Trial\n# YAML comment\n---',
    'Methods\n=======',
    '~~~{r first plot, echo=FALSE}\n# R comment\nplot(x)\n~~~',
    '## Results',
    '~~~{python}\n# Python comment\n~~~',
    '~~~{r, label="second plot"}\nplot(y)\n~~~',
    prose,
    '## Discussion',
    '### Results',
    'The final paragraph.'
  ].join('\n\n');
}

test('R Markdown outline reveals folded chunks and maps the return selection through edits', async (t) => {
  const { page, path, requests, errors } = await trial(t, { visible: false });
  const saved = outlineArticle();
  writeFileSync(path, saved);
  await page.reload();
  const ui = page.frames()[1];
  await ui.getByText('Ready', { exact: true }).waitFor();
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const field = ui.getByRole('combobox', { name: 'Search headings and R chunks' });
  const source = ui.locator('#source .cm-content:focus');
  await button('Review').click();
  await button('Set checkpoint').click();
  await button('Review').click();
  await replacePhrase(page, ui, 'Discussion', 'Draft heading');
  await button('Review').click();
  await ui.getByLabel('Changes only').check();
  await ui.locator('.cm-collapsedLines').first().waitFor();
  await page.setViewportSize({ width: 390, height: 780 });
  await button('Outline').click();
  await accessibility(ui);
  const rows = ui.getByRole('listbox').getByRole('option');
  assert.equal(await rows.count(), 6);
  await field.fill('results');
  assert.equal(await rows.count(), 2);
  assert.match(await rows.first().innerText(), /Methods/);
  assert.match(await rows.last().innerText(), /Draft heading/);
  await rows.first().click();
  await source.waitFor();
  assert.equal(await field.inputValue(), 'results');
  await rows.last().click();
  await source.waitFor();
  for (let i = 0; i < 'Results'.length; i++) await page.keyboard.press('Shift+ArrowRight');
  await field.fill('plot');
  await field.press('ArrowDown');
  await field.press('Enter');
  await source.waitFor();
  assert.ok(await ui.getByLabel('Changes only').isChecked());
  await page.keyboard.insertText('# New note\n');
  await page.keyboard.press('Shift+F8');
  await source.waitFor();
  await page.keyboard.insertText('Findings');
  await field.fill('findings');
  assert.match(await rows.innerText(), /Draft heading/);
  await field.press('F8');
  assert.ok(await field.isHidden());
  await source.waitFor();
  assert.equal(read(path), saved);
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+s');
  await ui.getByText('Saved', { exact: true }).waitFor();
  const expected = saved
    .replace('Discussion', 'Draft heading')
    .replace('plot(y)', '# New note\nplot(y)');
  assert.equal(read(path), expected);
  await page.keyboard.press(redoShortcut);
  await save(ui, ui.locator('#save'));
  assert.equal(read(path), expected.replace('### Results', '### Findings'));
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('notebook outline stays open for a second choice and returns to the edited selection', async (t) => {
  const { page, path, errors, requests } = await trial(t, { format: 'notebook', visible: false });
  const data = JSON.parse(read(path));
  data.cells[0].source.push('\n\n~~~python\n# Hidden\n~~~\n\nSpacing\n-------');
  const saved = JSON.stringify(data);
  writeFileSync(path, saved);
  await page.reload();
  const ui = page.frames()[1];
  await ui.getByText('Ready', { exact: true }).waitFor();
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const field = ui.getByRole('combobox', { name: 'Search headings and cells' });
  const rows = ui.getByRole('listbox').getByRole('option');
  const focused = (number) => ui.locator('article[data-cell="' + number + '"] .cm-content:focus');
  await button('Review').click();
  await button('Set checkpoint').click();
  await ui.getByLabel('Changes only').check();
  await ui.locator('.fold').first().waitFor();
  await page.setViewportSize({ width: 390, height: 780 });
  await button('Outline').click();
  await accessibility(ui);
  assert.equal(await rows.count(), 4);
  await field.fill('spacing');
  assert.equal(await rows.count(), 2);
  await field.press('ArrowDown');
  await field.press('Enter');
  await focused(4).waitFor();
  assert.equal(await field.inputValue(), 'spacing');
  await rows.first().click();
  await focused(1).waitFor();
  for (let i = 0; i < 'Spacing'.length; i++) await page.keyboard.press('Shift+ArrowRight');
  await field.fill('2');
  await field.press('Enter');
  await focused(2).waitFor();
  await field.fill('Four turns');
  await field.press('Enter');
  await focused(1).waitFor();
  await page.keyboard.insertText('Draft ');
  assert.match(await rows.innerText(), /Draft Four turns/);
  await button('Outline').click();
  assert.ok(await field.isHidden());
  await button('Jump back').click();
  await focused(2).waitFor();
  await page.keyboard.press('Shift+F8');
  await focused(1).waitFor();
  await page.keyboard.insertText('Distance');
  assert.equal(read(path), saved);
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('F8');
  await field.fill('spacing');
  assert.equal(await rows.count(), 2);
  await field.press('Escape');
  await focused(1).waitFor();
  await page.keyboard.press(redoShortcut);
  await save(ui, ui.locator('#save'));
  const expected = data.cells[0].source
    .join('')
    .replace('Four turns', 'Draft Four turns')
    .replace('Spacing', 'Distance');
  const actual = JSON.parse(read(path));
  assert.equal(actual.cells[0].source.join(''), expected);
  assert.deepEqual(actual.cells.slice(1), data.cells.slice(1));
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});
