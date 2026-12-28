import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import axe from 'axe-core';
import { open } from './desktop.mjs';

const read = (path) => readFileSync(path, 'utf8');
function fixture(t, ext) {
  const dir = mkdtempSync(join(tmpdir(), 'editor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const name = 'try-me.' + ext;
  const path = join(dir, name);
  const original = read('examples/' + name);
  writeFileSync(path, original);
  const git = (...args) =>
    execFileSync('/usr/bin/git', args, {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
    });
  git('init', '-q');
  git('add', name);
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=local@example.invalid',
    'commit',
    '-qm',
    'Original'
  );
  return { path, original };
}
async function accessibility(ui) {
  await ui.evaluate(axe.source);
  const issues = await ui.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      iframes: false
    });
    return result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]);
  });
  assert.deepEqual(issues, []);
}

for (const [name, ext, phrase] of [
  ['notebook-editor', 'ipynb', 'winds around'],
  ['rmd-editor', 'Rmd', 'first map']
]) {
  test(
    name + ' edits the draft, reviews the change and protects external edits',
    { timeout: 90000 },
    async (t) => {
      const { path, original } = fixture(t, ext);
      const browser = await chromium.launch({
        channel: process.env.CHROMIUM_CHANNEL || 'chrome',
        args: ['--disable-background-networking']
      });
      t.after(() => browser.close());
      const page = await browser.newPage({ viewport: { width: 1080, height: 750 } });
      page.setDefaultTimeout(6500);
      const errors = [],
        requests = [];
      page.on('pageerror', (e) => {
        errors.push(e.message);
        console.error(e.message);
      });
      await page.route('**/*', (route) => {
        requests.push(route.request().url().slice(0, 100));
        return route.abort();
      });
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
      await ui.getByText(/^Git ·/).waitFor();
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

async function checkConflict(ui, page, path, original) {
  await ui.locator('main .cm-content').first().focus();
  await page.keyboard.insertText('new draft');
  writeFileSync(path, original);
  await page.keyboard.press('ControlOrMeta+s');
  await ui
    .getByText(/changed on disk/)
    .first()
    .waitFor();
  assert.equal(read(path), original);
  await ui
    .locator('main .cm-content')
    .getByText(/new draft/)
    .first()
    .waitFor();
  await page.setViewportSize({ width: 390, height: 720 });
  assert.equal(await ui.evaluate(() => document.documentElement.scrollWidth), 390);
}
