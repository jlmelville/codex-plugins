import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture, read, replacePhrase } from './fixtures.mjs';

function article(ext, original) {
  const lines = Array.from({ length: 90 }, (_, i) => 'Paragraph ' + i + ' about distances.');
  if (ext === 'html')
    return '<main>\n' + lines.map((p) => '<p>' + p + '</p>').join('\n') + '\n</main>';
  if (ext === 'Rmd') return lines.join('\n\n');
  const book = JSON.parse(original);
  book.cells.at(-1).source = lines.join('\n\n');
  return JSON.stringify(book);
}

async function checkSplit(page, ui, divider) {
  const share = () =>
    ui.evaluate(() => {
      const source = document.querySelector('#source'),
        preview = document.querySelector('#pane');
      const size = source.offsetTop === preview.offsetTop ? 'offsetWidth' : 'offsetHeight';
      return Math.round((100 * source[size]) / (source[size] + preview[size]));
    });
  assert.equal(await share(), 50);
  const { x, y, width, height } = await divider.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 165, y + height / 2, { steps: 4 });
  await page.mouse.up();
  const wide = await share();
  assert.ok(wide > 60 && wide < 70);
  await ui.locator('#outline').click();
  assert.equal(await share(), wide);
  await page.setViewportSize({ width: 780, height: 720 });
  assert.equal(await share(), wide);
  await page.setViewportSize({ width: 420, height: 740 });
  await ui.locator('[role=separator][aria-orientation=horizontal]').waitFor();
  assert.equal(await share(), 50);
  await divider.press('ArrowUp');
  assert.equal(await share(), 45);
  await divider.press('Enter');
  assert.equal(await share(), 50);
  await page.setViewportSize({ width: 1080, height: 750 });
  await ui.locator('[role=separator][aria-orientation=vertical]').waitFor();
  assert.equal(await share(), wide);
  await divider.dblclick();
  assert.equal(await share(), 50);
  await ui.locator('#outline').click();
}

for (const [ext, name] of [
  ['ipynb', 'notebook-editor'],
  ['Rmd', 'rmd-editor'],
  ['html', 'web-editor']
]) {
  test(
    name + ' resizes around Outline and keeps a live preview in place until Follow resumes',
    async (t) => {
      const { path, original } = fixture(t, ext);
      const input = article(ext, original);
      writeFileSync(path, input);
      const { page, errors, requests } = await browserPage(t);
      const ui = await open(t, page, name, path, { quarto: false });
      const divider = ui.getByRole('separator', { name: 'Source pane size' });
      const follow = ui.getByRole('checkbox', { name: 'Follow', exact: true });
      const toggle = ui.locator('#preview');
      assert.ok(await divider.isHidden());
      await toggle.click();
      const book = ext === 'ipynb';
      const preview = book ? ui.locator('#rendered') : ui.childFrames()[0];
      const scroll = book ? ui.locator('#pane') : preview.locator('html');
      await preview.getByText('Paragraph 85 about distances.').waitFor();
      await checkSplit(page, ui, divider);
      assert.ok(await follow.isChecked());
      await follow.uncheck();
      await scroll.evaluate((el) => {
        el.scrollTop = 310;
      });
      await replacePhrase(page, ui, 'Paragraph 85', 'Fresh draft');
      await preview.getByText('Fresh draft about distances.').waitFor();
      const painted = () =>
        ui.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
      await painted();
      assert.equal(await scroll.evaluate((el) => el.scrollTop), 310);
      if (book) {
        await ui.locator('#refresh').click();
        await ui.locator('#previewInfo').filter({ hasText: /Live/ }).waitFor();
        assert.equal(await scroll.evaluate((el) => el.scrollTop), 310);
      }
      await follow.check();
      await painted();
      assert.ok(await scroll.evaluate((el) => el.scrollTop > 1000));
      await toggle.click();
      assert.ok(await divider.isHidden());
      assert.ok(await follow.isHidden());
      assert.equal(read(path), input);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, []);
    }
  );
}
