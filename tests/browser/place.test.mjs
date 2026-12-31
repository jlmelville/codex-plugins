import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { open, startServer } from './desktop.mjs';
import { browserPage, fixture, longArticle, read } from './fixtures.mjs';

function makeFile(t, name, ext) {
  const { path, original } = fixture(t, ext);
  const dataDir = join(dirname(path), 'profile');
  mkdirSync(dataDir);
  const text = longArticle(ext, original);
  writeFileSync(path, text);
  return { name, ext, path, dataDir, text };
}

async function records(dir, predicate) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const stored = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(read(join(dir, f))));
    if (predicate(stored)) return;
    await delay(50);
  }
  assert.fail('No matching position on disk in ' + dir);
}

async function visit(file, check) {
  await using cleanup = new AsyncDisposableStack();
  const t = {
    after(fn) {
      cleanup.defer(fn);
    }
  };
  const { page, errors, requests } = await browserPage(t);
  const ui = await open(t, page, file.name, file.path, { dataDir: file.dataDir, quarto: false });
  const notebook = file.ext === 'ipynb';
  const source = ui.locator(notebook ? 'main' : '#source .cm-scroller');
  async function preview() {
    await ui.locator('#preview').click();
    const frame = notebook ? ui : ui.childFrames()[0];
    if (notebook) await ui.locator('#previewInfo').filter({ hasText: /Live/ }).waitFor();
    else await frame.getByText('Paragraph 85 about distances.').waitFor();
    return frame.locator(notebook ? '#pane' : 'html');
  }
  await check({ ui, page, source, preview, notebook });
  assert.equal(read(file.path), file.text);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
}

const scroll = (loc) => loc.evaluate((el) => el.scrollTop);
async function selectPassage(ui) {
  await ui.locator('#find').click();
  const field = ui.getByRole('textbox', { name: /Find in/ });
  await field.fill('Paragraph 85');
  await field.press('Enter');
  await ui.locator('.cm-searchMatch-selected').first().waitFor();
  await field.press('Escape');
}

for (const [name, ext] of [
  ['notebook-editor', 'ipynb'],
  ['web-editor', 'html'],
  ['rmd-editor', 'Rmd']
]) {
  test(
    name + ' remembers the saved selection, pane sizes and paused preview across fresh processes',
    async (t) => {
      const file = makeFile(t, name, ext);
      let sourceTop;
      await visit(file, async ({ ui, source, preview, notebook }) => {
        if (notebook) await ui.locator('#context').check();
        const pane = await preview();
        await ui.locator('#follow').uncheck();
        await ui.locator('.divider').press('ArrowRight');
        await selectPassage(ui);
        await pane.evaluate((el) => {
          el.scrollTop = 310;
        });
        await records(
          file.dataDir,
          (items) =>
            items.some((o) => o.width === 55 && !o.follow) &&
            items.some(
              (o) => o.preview === 310 && o.source > 900 && Math.abs(o.anchor - o.head) === 12
            )
        );
        sourceTop = await scroll(source);
      });
      await visit(file, async ({ ui, page, source, preview, notebook }) => {
        assert.ok(await ui.locator('#pane').isHidden());
        if (notebook) assert.ok(await ui.locator('#context').isChecked());
        const pane = await preview();
        assert.equal(await ui.locator('.divider').getAttribute('aria-valuenow'), '55');
        assert.equal(await ui.locator('#follow').isChecked(), false);
        assert.equal(await scroll(pane), 310);
        assert.ok(Math.abs((await scroll(source)) - sourceTop) < 40, 'reopened near the same line');
        await page.keyboard.press('F8');
        await ui.locator('#reference').click();
        assert.match(
          await ui.getByRole('textbox', { name: 'Passage reference' }).inputValue(),
          /\n\nParagraph 85$/
        );
        await page.keyboard.press('Escape');
        await ui.getByRole('button', { name: 'Forget place' }).click();
        await ui.getByText('Place forgotten').waitFor();
        await records(file.dataDir, (items) => items.length === 1 && items[0].width === 55);
      });
    }
  );

  test(name + ' only accepts bounded place records for the selected path', async (t) => {
    const { path, dataDir } = makeFile(t, name, ext);
    const plugin = await startServer(t, name, path, dataDir);
    const tool = name.split('-')[0] + '_place';
    const call = (args, file) => plugin.call({ name: tool, arguments: args }, file);
    const position = { revision: 9, source: 86 };
    assert.equal((await call({ position }, '')).isError, true);
    assert.equal((await call({ position: { ...position, draft: 'never on disk' } })).isError, true);
    assert.equal((await call({ position: { revision: 4, anchor: -1 } })).isError, true);
    assert.equal(readdirSync(dataDir).length, 0);
    assert.ok(!(await call({ position })).isError);
    const other = join(dirname(path), 'other', 'try-me.' + ext);
    assert.deepEqual((await call({}, other))._meta, {});
    assert.deepEqual((await call({}))._meta, { position });
    const files = readdirSync(dataDir);
    assert.equal(files.length, 1);
    assert.deepEqual(JSON.parse(read(join(dataDir, files[0]))), position);
  });
}

test('a notebook with only code can still forget its place', async (t) => {
  const file = makeFile(t, 'notebook-editor', 'ipynb');
  const book = JSON.parse(file.text);
  book.cells = book.cells.filter((cell) => cell.cell_type === 'code');
  file.text = JSON.stringify(book);
  writeFileSync(file.path, file.text);
  await visit(file, async ({ ui }) => {
    await ui.locator('#context').check();
    await records(file.dataDir, (items) => items.some((o) => o.revision !== undefined));
    await ui.locator('#outline').click();
    assert.ok(await ui.locator('#reference').isDisabled());
    await ui.getByRole('button', { name: 'Forget place' }).click();
    await records(file.dataDir, (items) => items.length === 1 && items[0].code);
  });
});

test('a changed notebook locates the moved cell without restoring a stale selection', async (t) => {
  const file = makeFile(t, 'notebook-editor', 'ipynb');
  await visit(file, async ({ ui }) => {
    await selectPassage(ui);
    await records(file.dataDir, (items) =>
      items.some((o) => o.cell === 3 && o.identity !== undefined)
    );
  });
  const book = JSON.parse(file.text);
  const target = book.cells.pop();
  book.cells[0].source = Array.from({ length: 65 }, (_, i) => 'A new introduction ' + i).join(
    '\n\n'
  );
  book.cells.splice(1, 0, target);
  file.text = JSON.stringify(book);
  writeFileSync(file.path, file.text);
  await visit(file, async ({ ui, source }) => {
    const moved = ui.locator('article[data-cell="2"]');
    await moved.waitFor();
    assert.ok((await scroll(source)) > 500);
    assert.ok(Math.abs((await moved.boundingBox()).y - (await source.boundingBox()).y) < 50);
    assert.equal(await ui.evaluate(() => getSelection().toString()), '');
  });
});

test('an external insertion relocates a unique line and leaves stale selection behind', async (t) => {
  const file = makeFile(t, 'rmd-editor', 'Rmd');
  await visit(file, async ({ ui }) => {
    await selectPassage(ui);
    await records(file.dataDir, (items) =>
      items.some((o) => o.anchor !== o.head && o.identity !== undefined)
    );
  });
  file.text = 'New opening paragraph.\n\n' + file.text;
  writeFileSync(file.path, file.text);
  await visit(file, async ({ ui, page }) => {
    assert.ok(await ui.locator('#pane').isHidden());
    await page.keyboard.press('F8');
    await ui.locator('#reference').click();
    assert.match(
      await ui.getByRole('textbox', { name: 'Passage reference' }).inputValue(),
      /\n\nParagraph 85 about distances\.$/
    );
  });
});
