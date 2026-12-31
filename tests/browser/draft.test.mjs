import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture, read, replacePhrase } from './fixtures.mjs';

async function openPreview(t, original) {
  const { path } = fixture(t, 'Rmd');
  writeFileSync(path, original);
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path, { quarto: false });
  await ui.locator('#preview').click();
  const frame = ui.childFrames()[0];
  const first = frame.locator('main p').first();
  await first.waitFor();
  const progress = ui.locator('#progress');
  const edit = (word, text) => replacePhrase(page, ui, word, text);
  t.after(() => {
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  });
  return { path, page, ui, frame, first, progress, edit };
}

test('a prose draft preserves markup, undoes cleanly and is removed on a disk conflict', async (t) => {
  const original =
    'The `iris` dataset gives petal and sepal lengths\r\nfor **three** species.\r\n\r\nAnother paragraph.';
  const { page, ui, path, frame, first, edit, progress } = await openPreview(t, original);
  const initial = await first.innerHTML();
  const code = await first.locator('code').elementHandle();
  await edit('dataset gives', 'dataset records');
  await edit('petal and', 'petal\nand');
  await edit('Another', 'A different');
  assert.match(await progress.textContent(), /^Draft/);
  assert.match(await first.innerText(), /iris dataset records/);
  assert.equal(await frame.locator('p').last().innerText(), 'A different paragraph.');
  assert.equal(await code.evaluate((node) => node.isConnected), true);
  assert.equal(read(path), original);

  await edit('species', '<img src="https://example.invalid/x">');
  assert.equal(await first.innerHTML(), initial);
  assert.equal(await frame.locator('img').count(), 0);
  assert.equal(await frame.locator('p').last().innerText(), 'A different paragraph.');
  await page.keyboard.press('ControlOrMeta+z');
  assert.match(await first.innerText(), /dataset records/);
  writeFileSync(path, original + '\r\nExternal edit.');
  await ui.locator('#save').click();
  await progress.filter({ hasText: 'paused' }).waitFor();
  assert.equal(await first.innerHTML(), initial);
  assert.equal(await frame.locator('p').last().innerText(), 'Another paragraph.');
  assert.match(await ui.locator('#source').innerText(), /dataset records/);
  assert.equal(read(path), original + '\r\nExternal edit.');
});

test('unfinished emphasis stays readable and the draft agrees with Save', async (t) => {
  const original = 'First thought.\n\nMiddle thought.\n\nLast thought.';
  const { page, ui, path, frame, edit, progress } = await openPreview(t, original);
  const prose = frame.locator('main p');
  await edit('First', 'An opening');
  await edit('Middle', 'Central');
  await edit('Last', 'Final');
  await edit('Central', '*Central');
  assert.equal(await prose.nth(1).innerText(), '*Central thought.');
  await page.keyboard.insertText('*');
  assert.deepEqual(await prose.allInnerTexts(), [
    'An opening thought.',
    'Central thought.',
    'Final thought.'
  ]);
  assert.equal(await prose.locator('em').textContent(), 'Central');
  assert.match(await progress.innerText(), /^Draft/);
  assert.equal(read(path), original);
  await edit('*Central*', 'Central');
  assert.equal(await prose.locator('em').count(), 0);
  assert.equal(await prose.nth(1).innerText(), 'Central thought.');

  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await prose.locator('em').textContent(), 'Central');
  await edit('Final', 'One last');
  assert.equal(await prose.last().innerText(), 'One last thought.');
  await ui.locator('#save').click();
  await progress.filter({ hasText: 'Up to date' }).waitFor();
  assert.equal(await prose.locator('em').innerText(), 'Central');
  assert.equal(read(path), 'An opening thought.\n\n*Central* thought.\n\nOne last thought.');
});

test('inline drafts preserve saved links and recover after undoing a URL change', async (t) => {
  const original = 'Use *local radius* for `k = 15` and **see** [details](#more).';
  const { page, first, edit, progress } = await openPreview(t, original);
  const saved = await first.innerHTML();
  const link = await first.locator('a').elementHandle();
  await edit('local', 'regional');
  await edit('see', 'read');
  assert.equal(await first.locator('em').innerText(), 'regional radius');
  assert.equal(await first.locator('strong').innerText(), 'read');
  await edit('*regional radius*', 'regional radius');
  await edit('**read**', 'read');
  await edit('`k = 15`', 'k = 15');
  assert.equal(await first.locator('em, strong, code').count(), 0);
  assert.equal(await first.innerText(), 'Use regional radius for k = 15 and read details.');
  await edit('regional radius', '__regional__ _radius_');
  assert.equal(await first.locator('strong').innerText(), 'regional');
  assert.equal(await first.locator('em').innerText(), 'radius');
  assert.equal(await link.evaluate((node) => node.isConnected), true);
  await edit('#more', '#other');
  assert.equal(await first.innerHTML(), saved);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await first.locator('strong').innerText(), 'regional');
  assert.match(await progress.innerText(), /^Draft/);
});

test('literal code is text, while inline R falls back only in its own paragraph', async (t) => {
  const original = 'Run this example.\n\nMore prose.';
  const { frame, first, edit, progress } = await openPreview(t, original);
  await edit('More', '**Other**');
  const literal = '<img src="https://example.invalid/x">';
  await edit('example.', '`' + literal + '`.');
  assert.equal(await first.locator('code').textContent(), literal);
  assert.equal(await first.locator('img').count(), 0);
  assert.match(await progress.innerText(), /^Draft/);
  await edit(literal, 'R CMD check');
  assert.equal(await first.locator('code').textContent(), 'R CMD check');
  await edit('R CMD check', 'r#2 + 2');
  assert.equal(await first.innerText(), 'Run this example.');
  await edit('r#2 + 2', 'r 2 + 2');
  assert.equal(await first.innerText(), 'Run this example.');
  assert.equal(await frame.locator('strong').innerText(), 'Other');
  assert.match(await progress.innerText(), /Partial draft/);
});

test('an unclosed fence suspends the drafts it turns into code', async (t) => {
  const original = 'First thought.\n\nMarker.\n\nLast thought.';
  const { page, frame, edit, progress } = await openPreview(t, original);
  const prose = frame.locator('main p');
  await edit('First', 'New first');
  await edit('Last', 'New last');
  await edit('Marker.', '~~~');
  assert.deepEqual(await prose.allInnerTexts(), ['New first thought.', 'Marker.', 'Last thought.']);
  assert.match(await progress.innerText(), /Partial draft/);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await prose.last().innerText(), 'New last thought.');
});

test('ambiguous text, nested markup, headings, math and structural changes wait for a render', async (t) => {
  const original = 'A `literal` here.\n\n## Section\n\nRepeated.\n\nRepeated.\n\nArea $x^2$.';
  const { page, ui, frame, edit, progress } = await openPreview(t, original);
  const main = frame.locator('main');
  const saved = await main.innerHTML();
  for (const [word, text] of [
    ['Repeated', 'Edited'],
    ['here.', '*a **nested** phrase*.'],
    ['Section', 'New section'],
    ['x^2', 'x^3'],
    ['here.', 'here.\n\nNew paragraph.'],
    ['A ', '- A ']
  ]) {
    await edit(word, text);
    assert.match(await progress.textContent(), /Save to update/, word);
    assert.equal(await main.innerHTML(), saved);
    await page.keyboard.press('ControlOrMeta+z');
    assert.match(await progress.textContent(), /Up to date/);
  }
  assert.equal(await ui.locator('#save').isDisabled(), true);
});

test('the arriving saved render keeps newer prose provisional until its own save', async (t) => {
  const { path, page, ui, first, edit, progress } = await openPreview(t, 'Original sentence.');
  // Hold a real Pandoc reply until the next edit. Later saves run normally.
  await page.evaluate(() => {
    const relay = window.relay;
    window.relay = async (method, params) => {
      const reply = await relay(method, params);
      if (params?.name === 'preview_rmd') {
        window.relay = relay;
        await new Promise((resolve) => {
          window.releasePreview = resolve;
        });
      }
      return reply;
    };
  });
  await edit('Original', 'Saved');
  await ui.locator('#save').click();
  await page.waitForFunction(() => !!window.releasePreview);
  await edit('sentence', 'passage');
  assert.equal(await first.innerText(), 'Saved passage.');
  await page.evaluate(() => window.releasePreview());
  await progress.filter({ hasText: 'Draft · Save to render' }).waitFor();
  assert.equal(await first.innerText(), 'Saved passage.');
  assert.equal(read(path), 'Saved sentence.');
  await ui.locator('#save').click();
  await progress.filter({ hasText: 'Up to date' }).waitFor();
  assert.equal(read(path), 'Saved passage.');
  assert.equal(await first.innerText(), 'Saved passage.');
});
