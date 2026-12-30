/* global cells, cm */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { open } from './desktop.mjs';
import { browserPage, fixture } from './fixtures.mjs';

async function reviewNotebook(t, edit) {
  const { path, original } = fixture(t, 'ipynb');
  if (edit) {
    const book = JSON.parse(original);
    edit(book);
    writeFileSync(path, JSON.stringify(book));
  }
  const { page, errors } = await browserPage(t);
  t.after(() => assert.deepEqual(errors, []));
  const ui = await open(t, page, 'notebook-editor', path);
  await ui.locator('#review').click();
  await ui.locator('#remaining').waitFor();
  return ui;
}

test('notebook toolbar Undo follows typing across cells, including a local Undo and Redo', async (t) => {
  const ui = await reviewNotebook(t);
  const result = await ui.evaluate(() => {
    const a = cells.get(0).view;
    const b = cells.get(1).view;
    function type(view, text) {
      view.dispatch({
        changes: { from: 0, insert: text },
        annotations: cm.state.Transaction.time.of(1000),
        userEvent: 'input.type'
      });
    }
    type(a, 'x');
    type(b, 'y');
    type(a, 'z');
    type(a, 'w');
    const undo = document.querySelector('#undo');
    const depths = () => [cm.commands.undoDepth(a.state), cm.commands.undoDepth(b.state)];
    const steps = [depths()];
    undo.click();
    steps.push(depths(), a.state.doc.sliceString(0, 1));
    cm.commands.undo(a);
    cm.commands.redo(a);
    undo.click();
    steps.push(depths());
    undo.click();
    steps.push(depths(), undo.disabled);
    return steps;
  });
  assert.deepEqual(result, [[2, 1], [1, 1], 'x', [0, 1], [0, 0], true]);
});

test('notebook Undo discards evicted groups, keeping the latest edit', async (t) => {
  const ui = await reviewNotebook(t);
  const result = await ui.evaluate(() => {
    const a = cells.get(0).view;
    const b = cells.get(1).view;
    function insert(view, text) {
      view.dispatch({
        changes: { from: 0, insert: text },
        annotations: cm.commands.isolateHistory.of('full')
      });
    }
    for (let i = 0; i < 120; i++) insert(a, 'a');
    insert(b, 'B');
    insert(a, 'Z');
    const undo = document.querySelector('#undo');
    const retained = cm.commands.undoDepth(a.state);
    undo.click();
    const heads = [a, b].map((view) => view.state.doc.sliceString(0, 1));
    for (let i = 0; i < retained; i++) undo.click();
    return { heads, disabled: undo.disabled };
  });
  assert.deepEqual(result, { heads: ['a', 'B'], disabled: true });
});

test('locked Markdown differences remain navigable without counting as decisions', async (t) => {
  const ui = await reviewNotebook(t, ({ cells }) => {
    cells[1].metadata.editable = false;
    cells[1].source = 'Changed by another writer.';
    cells[0].source = 'An editable change.';
  });
  const remaining = ui.locator('#remaining');
  assert.equal(await remaining.innerText(), '1 left · 1 read-only difference');
  await ui.locator('[data-action=keep]').click();
  assert.equal(await remaining.innerText(), '1 read-only difference');
  assert.ok(await ui.locator('#next').isEnabled());
  assert.equal(await ui.locator('[data-action=keep]').count(), 0);
});
