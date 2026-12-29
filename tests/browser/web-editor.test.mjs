import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { open } from './desktop.mjs';
import { fixture, read, browserPage, accessibility, checkConflict } from './fixtures.mjs';

// Click a specific occurrence on a real rendered line. The saved file must
// show exactly where the insertion landed, including wrapped whitespace.
async function clickWord(locator, word) {
  await locator.scrollIntoViewIfNeeded();
  const position = await locator.evaluate((el, term) => {
    const node = el.firstChild;
    const pos = node.data.lastIndexOf(term);
    const range = document.createRange();
    range.setStart(node, pos);
    range.setEnd(node, pos + term.length);
    const rect = range.getBoundingClientRect(),
      parent = el.getBoundingClientRect();
    return { x: rect.x + rect.width / 2 - parent.x, y: rect.y + rect.height / 2 - parent.y };
  }, word);
  await locator.dblclick({ position });
}

test('editing a repeated word updates the draft, preserves CRLF and detects conflicts', async (t) => {
  const { path, original } = fixture(t, 'html');
  const onDisk = original.replace(/\r?\n/g, '\r\n');
  writeFileSync(path, onDisk);
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'web-editor', path);
  const button = (name) => ui.getByRole('button', { name, exact: true });
  await button('Preview').click();
  await ui.getByText('Live · scripts off', { exact: true }).waitFor();
  const preview = ui.childFrames()[0];
  await preview.locator('svg path').waitFor();
  await accessibility(ui);
  await clickWord(preview.locator('main p').first(), 'circle');
  await page.keyboard.insertText('blue ');
  await preview.getByText(/blue circle growing/).waitFor();
  assert.equal(read(path), onDisk);
  await button('Review').click();
  await ui.locator('#compare').waitFor();
  assert.match(await ui.locator('#compare option:checked').textContent(), /^Git ·/);
  await ui.locator('.cm-collapsedLines').first().waitFor();
  await button('Rewrite').click();
  await ui.locator('#rewriteText .cm-content').press('ControlOrMeta+a');
  await page.keyboard.insertText('<p>Temporary passage</p>');
  await button('Keep rewrite').click();
  await preview.getByText('Temporary passage').waitFor();
  await button('Undo').click();
  await button('Find').click();
  const field = ui.getByRole('textbox', { name: 'Find in source' });
  await field.fill('equally spaced');
  await field.press('Enter');
  await ui.locator('.cm-searchMatch-selected').first().waitFor();
  await field.press('Escape');
  await button('Review').click();
  await page.keyboard.press('ControlOrMeta+s');
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), onDisk.replace('circle growing', 'blue circle growing'));
  await ui.locator('#width').selectOption('390');
  await ui.waitForFunction(() => document.querySelector('iframe').contentWindow.innerWidth === 390);
  await checkConflict(ui, page, path, onDisk);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('preview uses local assets, refreshes CSS and keeps page behavior inert', async (t) => {
  const { path } = fixture(t, 'html');
  const root = dirname(path);
  mkdirSync(join(root, 'styles'));
  const css = join(root, 'styles', 'site.css');
  writeFileSync(css, 'p {color: teal; background-image: url(../dot.svg)}');
  writeFileSync(
    join(root, 'dot.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3"/></svg>'
  );
  const markup = `<!doctype html><html><head>
    <base href="https://example.invalid/"><meta http-equiv="refresh" content="0;url=https://example.invalid">
    <link rel="stylesheet" href="https://example.invalid/site.css">
    <link rel="stylesheet" href="styles/site.css">
    <style>body{background-image:url('https://example.invalid/p.png')}</style>
    </head><body><p>Hello &amp; welcome</p>
    <script>document.body.textContent="Executed"</script>
    <a href="https://example.invalid/" onclick="document.body.remove()">Link</a>
    <iframe src="https://example.invalid/"></iframe>
    <img src="https://example.invalid/img.png" onerror="document.body.remove()">
    <img src="dot.svg">
    </body></html>`;
  writeFileSync(path, markup);
  const { page, requests, errors } = await browserPage(t);
  const ui = await open(t, page, 'web-editor', path);
  await ui.locator('#preview').click();
  await ui.getByText(/missing assets/).waitFor();
  const preview = ui.childFrames()[0];
  await preview.locator('a').click();
  assert.equal(
    await preview
      .locator('script,base,meta[http-equiv=refresh],iframe,[href],[onclick],[onerror]')
      .count(),
    0
  );
  assert.equal(await preview.locator('p').textContent(), 'Hello & welcome');
  const images = preview.locator('img[src]');
  assert.equal(await images.count(), 1);
  await images.evaluate((img) => img.decode());
  const background = await preview
    .locator('p')
    .evaluate((p) => getComputedStyle(p).backgroundImage);
  assert.match(background, /^url\("data:image\/svg\+xml;base64,/);
  writeFileSync(css, 'p {color: navy}');
  await ui.locator('#refresh').click();
  await ui.getByText(/missing assets/).waitFor();
  assert.equal(
    await preview.locator('p').evaluate((p) => getComputedStyle(p).color),
    'rgb(0, 0, 128)'
  );
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  assert.equal(read(path), markup);
});
