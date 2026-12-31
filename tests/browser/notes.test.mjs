import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { open, startServer } from './desktop.mjs';
import {
  accessibility,
  browserPage,
  fixture,
  longArticle,
  read,
  replacePhrase
} from './fixtures.mjs';

const first = {
  anchor: 'Paragraph 85 about distances.',
  title: 'Which metric?',
  kind: 'Check',
  note: 'An <img src="https://example.invalid/a"> and $x$ stay plain text.',
  question: 'What changes when we rescale the axes?'
};
const second = { ...first, title: 'Different scales', question: 'What about the last axis?' };
function articleFixture(t) {
  const { path } = fixture(t, 'Rmd');
  const dataDir = join(dirname(path), 'data');
  mkdirSync(dataDir);
  const source = longArticle('Rmd');
  writeFileSync(path, source);
  return { path, dataDir, source };
}
function submit(plugin, article, notes) {
  return plugin.callAsAgent({ name: 'add_rmd_notes', arguments: { article, notes } });
}

test('agents can only submit. Retries and concurrent writers preserve independent notes across restart', async (t) => {
  const { path, source, dataDir } = articleFixture(t);
  const writer = await startServer(t, 'rmd-editor', path, dataDir);
  assert.deepEqual(
    writer.tools.filter((x) => x._meta.ui.visibility.includes('model')).map((x) => x.name),
    ['add_rmd_notes']
  );
  const get = { name: 'rmd_notes', arguments: {} };
  assert.ok((await writer.callAsAgent(get)).isError);
  const another = join(dirname(path), 'other', 'try-me.Rmd');
  for (const [article, notes] of [
    ['relative.Rmd', [first]],
    [path + '.txt', [first]],
    [path, []],
    [path, Array(32).fill({ ...first, note: 'π'.repeat(2000) })],
    [path, [first, { ...second, anchor: '' }]],
    [path, [{ ...first, title: 'x'.repeat(121) }]],
    [path, [{ ...first, replace: true }]]
  ])
    assert.ok((await submit(writer, article, notes)).isError);
  assert.deepEqual(readdirSync(dataDir), []);
  const peer = await startServer(t, 'rmd-editor', path, dataDir);
  const retry = Object.fromEntries(Object.entries(first).reverse());
  const results = await Promise.all([submit(writer, path, [first]), submit(peer, path, [second])]);
  for (const result of results) {
    assert.ok(!result.isError && !result._meta);
    assert.ok(!JSON.stringify(result).includes(first.anchor));
  }
  assert.deepEqual(await submit(peer, path, [retry]), results[0]);
  const files = readdirSync(dataDir);
  assert.equal(files.length, 2);
  for (const name of files) {
    assert.equal(statSync(join(dataDir, name)).mode & 0o077, 0);
    assert.ok(!read(join(dataDir, name)).includes(path));
  }
  const reader = await startServer(t, 'rmd-editor', path, dataDir);
  const result = await reader.call(get);
  assert.deepEqual(result.content, []);
  assert.deepEqual(
    result._meta.notes.toSorted((a, b) => a.title.localeCompare(b.title)),
    [second, first]
  );
  assert.deepEqual((await reader.call(get, another))._meta.notes, []);
  assert.ok((await reader.call({ ...get, arguments: { article: path } }, another)).isError);
  // An identifier is not a file grant. It also works before a file exists.
  assert.ok(!(await submit(writer, another, [second])).isError);
  assert.deepEqual((await reader.call(get, another))._meta.notes, [second]);
  assert.equal(read(path), source);
});

test('a substituted note file cannot reveal another article’s notes or hide intact submissions', async (t) => {
  const { path, dataDir } = articleFixture(t);
  const plugin = await startServer(t, 'rmd-editor', path, dataDir);
  await submit(plugin, path, [first]);
  const [old] = readdirSync(dataDir);
  await submit(plugin, path + '.Rmd', [second]);
  const other = readdirSync(dataDir).find((name) => name !== old);
  const intact = { ...first, title: 'Another question' };
  await submit(plugin, path, [intact]);
  unlinkSync(join(dataDir, old));
  symlinkSync(join(dataDir, other), join(dataDir, old));
  const retry = await submit(plugin, path, [first]);
  assert.ok(retry.isError);
  assert.ok(!JSON.stringify(retry).includes(second.question));
  const result = await plugin.call({ name: 'rmd_notes', arguments: {} });
  assert.equal(result._meta.incomplete, true);
  assert.deepEqual(result._meta.notes, [intact]);
});

test('opening shows notes and targets a folded quote. Refresh respects the draft and jump history', async (t) => {
  const { path, source, dataDir } = articleFixture(t);
  const writer = await startServer(t, 'rmd-editor', path, dataDir);
  assert.ok(!(await submit(writer, path, [first])).isError);
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, 'rmd-editor', path, { dataDir });
  const panel = ui.locator('#readingNotes');
  const choose = (name) => panel.getByRole('button', { name });
  const selected = () => ui.evaluate(() => window.getSelection().toString());
  await panel.waitFor();
  assert.equal(await ui.locator('#notes').innerText(), 'Notes · 1');
  await ui.locator('#review').click();
  await ui.locator('#checkpoint').click();
  writeFileSync(path, source + '\nAn external change.');
  await ui.locator('#reload').click();
  await ui.getByText('Reloaded', { exact: true }).waitFor();
  await ui.locator('#compact').check();
  assert.equal(await ui.locator('.cm-line').filter({ hasText: first.anchor }).count(), 0);
  await choose(/Which metric/).click();
  assert.equal(await selected(), first.anchor);
  assert.equal(await panel.locator('img').count(), 0);
  assert.equal(await panel.locator('p').first().textContent(), first.note);
  await choose('Copy question').click();
  const question = ui.locator('#passage textarea');
  assert.ok((await question.inputValue()).includes(first.question));
  await question.press('Escape');
  await ui.locator('#back').click();
  assert.ok(await ui.locator('#back').isDisabled());
  await ui.locator('#outline').click();
  assert.ok(await panel.isHidden());
  await ui.locator('#notes').click();
  assert.ok(await ui.locator('#locations').isHidden());
  await replacePhrase(page, ui, 'Paragraph 15 about distances.', first.anchor);
  const before = await selected();
  await choose(/Which metric/).click();
  await panel.getByText(/occurs more than once/).waitFor();
  assert.equal(await selected(), before);
  await ui.locator('#undo').click();
  await replacePhrase(page, ui, first.anchor, 'My new draft.');
  await submit(writer, path, [second]);
  await choose('Refresh notes').click();
  await choose(/Different scales/).click();
  await panel.getByText(/no longer found/).waitFor();
  assert.equal(await panel.locator('article').count(), 2);
  assert.equal(read(path), source + '\nAn external change.');
  await ui.locator('#undo').click();
  await choose(/Which metric/).click();
  assert.equal(await selected(), first.anchor);
  assert.ok(await ui.locator('#pane').isHidden());
  await accessibility(ui);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
});
