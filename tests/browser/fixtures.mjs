import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import axe from 'axe-core';

export const read = (path) => readFileSync(path, 'utf8');
export function fixture(t, ext) {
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
export function longArticle(ext, original) {
  const lines = Array.from({ length: 110 }, (_, i) => 'Paragraph ' + i + ' about distances.');
  if (ext === 'html')
    return '<main>\n' + lines.map((p) => '<p>' + p + '</p>').join('\n') + '\n</main>';
  if (ext === 'Rmd') return lines.join('\n\n');
  const book = JSON.parse(original);
  book.cells.at(-1).source = lines.join('\n\n');
  return JSON.stringify(book);
}

export async function accessibility(ui) {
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

export async function reloadFromReview(ui) {
  await ui.getByRole('button', { name: 'More review actions' }).click();
  await ui.getByRole('button', { name: 'Reload & review', exact: true }).click();
}

export async function browserPage(t, { visible = false } = {}) {
  const browser = await chromium.launch({
    headless: !visible,
    chromiumSandbox: visible,
    channel: process.env.CHROMIUM_CHANNEL || 'chrome',
    args: ['--disable-background-networking']
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: visible ? null : { width: 1080, height: 750 } });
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
  return { page, requests, errors };
}

export async function replacePhrase(page, ui, phrase, replacement) {
  await ui.getByRole('button', { name: 'Find', exact: true }).click();
  const field = ui.getByRole('textbox', { name: /Find in/ });
  await field.fill(phrase);
  await field.press('Enter');
  await ui.locator('.cm-searchMatch-selected').first().waitFor();
  await field.press('Escape');
  await page.keyboard.insertText(replacement);
}

export async function checkConflict(ui, page, path, original) {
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
