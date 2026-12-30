import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { open } from './desktop.mjs';
import { fixture, read, browserPage } from './fixtures.mjs';

const dot =
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3"/></svg>';

test('optional body, mixed-case attributes and inline CSS keep the preview tied to source', async (t) => {
  const { path } = fixture(t, 'html');
  const markup =
    '<!doctype html><html LANG="en"><head><title>Title</title>' +
    '<link REL=" StyleSheet " HREF="site.css"><link rel="alternate stylesheet" href="alt.css">' +
    '</head><main><h1 CLASS="title">Hello</h1><p STYLE="background-image:url(dot.svg)">Earth</p>' +
    '<img SRC="dot.svg" ALT="dot"><svg viewBox="0 0 4 4" preserveAspectRatio="none"></svg></main></html>';
  writeFileSync(path, markup);
  writeFileSync(join(dirname(path), 'site.css'), '.title { color: teal }');
  writeFileSync(join(dirname(path), 'dot.svg'), dot);
  const { page, requests, errors } = await browserPage(t);
  const ui = await open(t, page, 'web-editor', path);
  await ui.locator('#preview').click();
  await ui.getByText('Live · scripts off', { exact: true }).waitFor();
  const preview = ui.childFrames()[0];
  assert.equal(await preview.locator('html').getAttribute('lang'), 'en');
  assert.equal(await preview.locator('body').textContent(), 'HelloEarth');
  assert.equal(
    await preview.locator('h1').evaluate((h) => getComputedStyle(h).color),
    'rgb(0, 128, 128)'
  );
  assert.match(
    await preview.locator('p').evaluate((p) => getComputedStyle(p).backgroundImage),
    /^url\("data:image\/svg\+xml;base64,/
  );
  await preview.locator('img[alt=dot]').evaluate((img) => img.decode());
  assert.equal(await preview.locator('svg').getAttribute('viewBox'), '0 0 4 4');
  assert.equal(await preview.locator('svg').getAttribute('preserveAspectRatio'), 'none');
  await preview.getByText('Earth').dblclick({ position: { x: 12, y: 8 } });
  await page.keyboard.insertText('Planet ');
  await preview.getByText('Planet Earth').waitFor();
  await ui.locator('#save').click();
  await ui.getByText('Saved', { exact: true }).waitFor();
  assert.equal(read(path), markup.replace('Earth', 'Planet Earth'));
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});

test('stylesheets keep priority and the same image stays over the limit across edits and Refresh', async (t) => {
  const { path } = fixture(t, 'html');
  const images = Array.from({ length: 128 }, (_, i) => '<img src="dot.svg?' + i + '">');
  writeFileSync(path, '<p>Draft</p><link rel="stylesheet" href="site.css">' + images.join(''));
  writeFileSync(join(dirname(path), 'dot.svg'), dot);
  writeFileSync(join(dirname(path), 'site.css'), 'p {color: teal}');
  const { page, requests, errors } = await browserPage(t);
  const ui = await open(t, page, 'web-editor', path);
  await ui.locator('#preview').click();
  const preview = ui.childFrames()[0];
  const summary = ui.locator('#missingAssets summary');
  await summary.click();
  async function check() {
    await summary.waitFor();
    assert.deepEqual(await ui.locator('#missingAssets li').allTextContents(), [
      '128-reference limit · dot.svg?127'
    ]);
    assert.equal(await preview.locator('img[src]').count(), 127);
    assert.equal(
      await preview.locator('p').evaluate((p) => getComputedStyle(p).color),
      'rgb(0, 128, 128)'
    );
  }
  await check();
  await ui.locator('#source .cm-content').press('ControlOrMeta+Home');
  await page.keyboard.insertText('New ');
  await preview.getByText('New', { exact: false }).first().waitFor();
  await check();
  await ui.locator('#refresh').click();
  await check();
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});

test('missing paths and size limits are explained as inert text and cleared on refresh', async (t) => {
  const { path } = fixture(t, 'html');
  const root = dirname(path);
  writeFileSync(path, '<link rel="stylesheet" href="site.css"><img src="big.svg">');
  writeFileSync(join(root, 'site.css'), 'body{background:url("<b>missing</b>.svg")}');
  writeFileSync(join(root, 'big.svg'), Buffer.alloc(4 * 1024 * 1024 + 1));
  const { page, requests, errors } = await browserPage(t);
  const ui = await open(t, page, 'web-editor', path);
  await ui.locator('#preview').click();
  await ui.getByText('2 missing assets').click();
  const details = ui.locator('#missingAssets');
  assert.equal(await details.locator('b').count(), 0);
  assert.deepEqual(await details.locator('li').allTextContents(), [
    '4 MiB batch limit · big.svg',
    'Missing or unsupported file · <b>missing</b>.svg (from site.css)'
  ]);
  writeFileSync(join(root, 'site.css'), '');
  writeFileSync(join(root, 'big.svg'), dot);
  await ui.locator('#refresh').click();
  await ui.getByText('Live · scripts off', { exact: true }).waitFor();
  assert.ok(await details.isHidden());
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});
