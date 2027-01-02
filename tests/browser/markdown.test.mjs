import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { open, startServer } from './desktop.mjs';
import { accessibility, browserPage, fixture, read, replacePhrase } from './fixtures.mjs';

test('width and source font size control wrapping without changing the draft or preview', async (t) => {
  const { path } = fixture(t, 'md');
  const line = 'word '.repeat(19) + 'final';
  writeFileSync(path, line);
  const { page } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path);
  await ui.locator('#preview').click();
  const source = ui.locator('#source .cm-line', { hasText: line });
  const rows = () =>
    source.evaluate((el) =>
      Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))
    );
  assert.ok((await rows()) > 1);
  await page.setViewportSize({ width: 1560, height: 800 });
  await ui.getByRole('separator', { name: 'Source pane size' }).press('End');
  assert.equal(await rows(), 1);

  const paragraph = ui.childFrames()[0].getByText(line, { exact: true });
  const font = (element) => element.evaluate((el) => getComputedStyle(el).fontSize);
  const previewSize = await font(paragraph);
  const originalSize = await font(source);
  await page.setViewportSize({ width: 1150, height: 800 });
  assert.ok((await rows()) > 1);
  const smaller = ui.getByRole('button', { name: /Decrease font size/ });
  await smaller.click();
  await smaller.click();
  assert.equal(await rows(), 1);
  assert.equal(await font(paragraph), previewSize);
  await ui.getByRole('button', { name: /Increase font size/ }).click();
  assert.equal(parseFloat(await font(source)), parseFloat(originalSize) - 1);
  await ui.getByRole('button', { name: /Reset font size/ }).click();
  assert.equal(await font(source), originalSize);
  assert.ok((await rows()) > 1);
  assert.equal(await source.textContent(), line);
  assert.ok(await ui.locator('#save').isDisabled());
  assert.equal(read(path), line);
});

test('Markdown previews the unsaved draft and jumps into a tight list without running its code', async (t) => {
  const { path, original } = fixture(t, 'md');
  const text =
    original +
    [
      '',
      '<script>throw Error("unexpected execution")</script>',
      '![image](https://example.invalid/plot.png)',
      '[link](file:///unavailable)',
      '```{r}\nstop("never run")\n```'
    ].join('\n\n');
  writeFileSync(path, text);
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path, { quarto: true });
  await replacePhrase(page, ui, 'Distances', 'Measures');
  await ui.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = ui.childFrames()[0];
  await preview.getByRole('heading', { name: 'Measures 0.2.0' }).waitFor();
  assert.equal(await preview.locator('table tbody tr').count(), 2);
  assert.equal(await preview.locator('math msqrt').count(), 1);
  assert.match(await preview.locator('pre').last().innerText(), /never run/);
  assert.equal(await preview.locator('[href], [src], img, script, object').count(), 0);
  await preview.locator('li code').dblclick({ position: { x: 12, y: 9 } });
  await ui.locator('#source .cm-content:focus').waitFor();
  await page.keyboard.insertText('new_');
  await preview.getByText('new_metric = "cosine"', { exact: true }).waitFor();
  assert.equal(read(path), text);
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(
    read(path),
    text.replace('Distances', 'Measures').replace('metric =', 'new_metric =')
  );
  await accessibility(ui);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('a plain Markdown file picks up its private comments and reviews the local Git version', async (t) => {
  const { path, original } = fixture(t, 'md');
  const dataDir = join(dirname(path), 'data');
  mkdirSync(dataDir);
  const writer = await startServer(t, 'rmd-editor', path, dataDir);
  const notes = [{ title: 'Definition', anchor: 'Euclidean', note: 'Is this **always** $x^2$?' }];
  const result = await writer.callAsAgent({
    name: 'add_rmd_notes',
    arguments: { article: path, notes }
  });
  assert.ok(!result.isError);
  const draft = original.replace('Distances', 'Measures');
  writeFileSync(path, draft);
  const { page, errors } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path, { dataDir });
  await ui.getByRole('button', { name: /Definition/ }).click();
  await ui.locator('#noteList math msup').waitFor();
  assert.equal(await ui.evaluate(() => window.getSelection().toString()), 'Euclidean');
  await ui.locator('#review').click();
  await ui.getByText('1 left', { exact: true }).waitFor();
  assert.equal(read(path), draft);
  assert.deepEqual(errors, []);
});
