import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { open } from './desktop.mjs';
import { trial } from './try-editor.mjs';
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

async function externalParagraph(page, number) {
  await page.getByRole('button', { name: 'Add external edit' }).click();
  await page.getByText('Edit ' + number + ' on disk', { exact: false }).waitFor();
}

async function checkFilteredConflict(ui, saved, path, first) {
  const button = (name) => ui.getByRole('button', { name, exact: true });
  await button('Change list').click();
  await button('Draft only 1').click();
  const rows = ui.locator('#changeRows button');
  assert.equal(await rows.count(), 1);
  assert.match(await rows.innerText(), /blue/);
  await button('Copy draft').click();
  const draft = ui.getByRole('textbox', { name: 'Draft source' });
  assert.equal(await draft.inputValue(), saved.replace('circle growing', 'blue circle growing'));
  await button('Close').click();
  await button('Keep my text').first().click();
  assert.equal(await rows.count(), 0);
  assert.equal(await ui.locator('#remaining').innerText(), '1 left');
  await ui.locator('#save').click();
  assert.equal(read(path), first);
  assert.match(await rows.innerText(), /Disk only/);
}

test('HTML checkpoints and disk review preserve both edits and the rest of the page', async (t) => {
  const { page, ui, path, requests, errors } = await trial(t, { visible: false, format: 'html' });
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const compare = ui.locator('#compare');
  const remaining = () => ui.locator('#remaining').innerText();
  const original = read(path);
  await button('Preview').click();
  const preview = ui.childFrames()[0];
  await clickWord(preview.locator('h2'), 'paper');
  await page.keyboard.insertText('plain ');
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  const saved = original.replace('Try it on paper', 'Try it on plain paper');
  assert.equal(read(path), saved);
  await button('Review').click();
  await button('Set checkpoint').click();
  await button('Review').click();
  await preview.getByText('Try it on plain paper').waitFor();
  await clickWord(preview.locator('main p').first(), 'circle');
  await page.keyboard.insertText('blue ');
  await preview.getByText(/blue circle growing/).waitFor();
  await externalParagraph(page, 1);
  const first = saved.replace(
    '    </main>',
    '      <p>External edit 1 from the standalone trial.</p>\n    </main>'
  );
  assert.equal(read(path), first);
  await page.keyboard.press('ControlOrMeta+s');
  await ui.getByText(/changed on disk/).waitFor();
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  assert.equal(await remaining(), '2 left');
  await checkFilteredConflict(ui, saved, path, first);
  await compare.selectOption('file');
  await ui.locator('#save').click();
  assert.equal(await compare.inputValue(), 'disk');
  assert.equal(await remaining(), '1 left');
  await button('Use disk text').click();
  await preview.getByText(/External edit 1/).waitFor();
  assert.equal(read(path), first);

  await externalParagraph(page, 2);
  const latest = read(path);
  await ui.locator('#save').click();
  await ui.getByText(/changed on disk/).waitFor();
  assert.equal(read(path), latest);
  await button('Reload & review').click();
  await ui.getByText(/Choose which text/).waitFor();
  await button('Keep my text').first().click();
  await button('Use disk text').click();
  await ui.getByText(/Review complete/).waitFor();
  await page.keyboard.press('ControlOrMeta+s');
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), latest.replace('circle growing', 'blue circle growing'));
  assert.equal(await compare.inputValue(), 'checkpoint');
  assert.equal(await remaining(), '2 left');
  await compare.selectOption('file');
  assert.equal(await remaining(), '3 left');
  await preview.getByText(/External edit 2/).waitFor();
  await preview.getByText(/blue circle growing/).waitFor();
  await preview.locator('svg path').waitFor();
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test('HTML reload refuses mixed endings, then reviews a clean CRLF update with scripts inert', async (t) => {
  const { path, original } = fixture(t, 'html');
  const { page, requests, errors } = await browserPage(t);
  const ui = await open(t, page, 'web-editor', path);
  const button = (name) => ui.getByRole('button', { name, exact: true });
  await button('Preview').click();
  await button('Review').click();
  await button('Set checkpoint').click();
  const mixed = original.replace('\n', '\r\n');
  writeFileSync(path, mixed);
  await button('Reload & review').click();
  await ui.getByText(/Mixed or unsupported/).waitFor();
  await ui.locator('#save').click();
  assert.equal(read(path), mixed);
  const latest = original
    .replace(
      '    </main>',
      '      <p>Disk paragraph</p>\n    </main>\n    <script>document.body.remove()</script>'
    )
    .replaceAll('\n', '\r\n');
  writeFileSync(path, latest);
  await button('Reload & review').click();
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  assert.equal(await ui.locator('#compare').inputValue(), 'checkpoint');
  assert.ok(await ui.locator('#save').isDisabled());
  const preview = ui.childFrames()[0];
  await preview.getByText('Disk paragraph', { exact: true }).waitFor();
  assert.equal(await preview.locator('script').count(), 0);
  await button('Review').click();
  await clickWord(preview.locator('main p').first(), 'circle');
  await page.keyboard.insertText('green ');
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), latest.replace('circle growing', 'green circle growing'));
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test('HTML outline jumps to folded link text and keeps the draft selection across edits', async (t) => {
  const { page, ui, path, requests, errors } = await trial(t, { visible: false, format: 'html' });
  const button = (name) => ui.getByRole('button', { name, exact: true });
  const field = ui.getByRole('combobox', { name: 'Search headings and links' });
  const rows = ui.getByRole('listbox').getByRole('option');
  const source = ui.locator('#source .cm-content:focus');
  const first = '<h2>Part <em>one</em></h2>';
  const second = '<h2>Part two</h2>';
  const link = '<a href="https://example.invalid/"\n  >  <b>Notes</b> &amp; t‑SNE</a>';
  const saved = [
    '<main><h1>Archive</h1>',
    '<!-- <h2>Notes</h2> -->',
    '<script>document.body.innerHTML = "<h2>Notes</h2>"</script>',
    '<nav><a href="#notes">Notes</a></nav>',
    first,
    link,
    '<p>More prose.</p>\n'.repeat(45),
    second,
    link,
    '</main>'
  ].join('\n');
  writeFileSync(path, saved);
  await button('Reload & review').click();
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  await button('Set checkpoint').click();
  await button('Review').click();
  await page.setViewportSize({ width: 390, height: 780 });
  await button('Outline').click();
  await field.press('Enter');
  await source.waitFor();
  await page.keyboard.insertText('My ');
  await button('Review').click();
  await ui.getByLabel('Changes only').check();
  await ui.locator('.cm-collapsedLines').first().waitFor();
  await accessibility(ui);
  assert.equal(await rows.count(), 3);
  await field.fill('notes');
  assert.equal(await rows.count(), 2);
  assert.match(await rows.first().innerText(), /Part one/);
  assert.match(await rows.last().innerText(), /Part two/);
  await field.fill('notes & t-sne');
  await rows.first().click();
  await source.waitFor();
  await rows.last().click();
  await source.waitFor();
  for (let i = 0; i < 'Notes'.length; i++) await page.keyboard.press('Shift+ArrowRight');
  await field.fill('part one');
  await field.press('Enter');
  await source.waitFor();
  await page.keyboard.insertText('Draft ');
  assert.match(await rows.innerText(), /Draft Part one/);
  await page.keyboard.press('Shift+F8');
  await source.waitFor();
  await page.keyboard.insertText('Essay');
  assert.ok(await ui.getByLabel('Changes only').isChecked());
  assert.equal(read(path), saved);
  await button('Outline').click();
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  const expected = saved
    .replace('Archive', 'My Archive')
    .replace('Part <em>', 'Draft Part <em>')
    .replace(second + '\n' + link, second + '\n' + link.replace('Notes', 'Essay'));
  assert.equal(read(path), expected);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});
