import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = (file) => readFileSync('plugins/rmd-editor/' + file, 'utf8');
const { cm, review, finder, findMatches } = runInNewContext(
  [
    read('vendor/codemirror.js'),
    read('review.js'),
    read('find.js'),
    '({ cm, review, finder, findMatches })'
  ].join('\n')
);

for (const editor of ['rmd-editor', 'notebook-editor', 'web-editor']) {
  test(editor + ' offline bundle and notices match its locked dependencies', () => {
    const { packages } = JSON.parse(readFileSync('tools/codemirror/package-lock.json', 'utf8'));
    const vendorDir = 'plugins/' + editor + '/vendor/';
    const vendor = readFileSync(vendorDir + 'codemirror.js', 'utf8');
    const notices = readFileSync(vendorDir + 'LICENSES.txt', 'utf8');
    for (const [dir, pin] of Object.entries(packages)) {
      if (!dir) continue;
      const name = dir.slice('node_modules/'.length);
      const label = name + '@' + pin.version;
      const expected =
        editor === 'web-editor'
          ? !['@lezer/markdown', '@codemirror/legacy-modes'].includes(name)
          : name !== '@lezer/html';
      assert.equal(vendor.includes('// ' + label + ' '), expected, label);
      assert.equal(notices.includes(label + '\n'), expected, label);
      assert.match(pin.integrity, /^sha512-/);
      assert.equal(pin.license, 'MIT');
      assert.ok(!pin.hasInstallScript);
    }
    assert.doesNotMatch(
      vendor,
      /<\/script|<!--|\b(?:fetch|eval|import|XMLHttpRequest|WebSocket)\s*\(/i
    );
  });
}

function session(original, draft, readOnly = false) {
  const view = {
    state: cm.state.EditorState.create({
      doc: draft,
      extensions: [
        cm.commands.history(),
        review.extensions,
        finder.extension,
        cm.state.EditorState.readOnly.of(readOnly)
      ]
    }),
    dispatch: (spec) => {
      view.state =
        spec instanceof cm.state.Transaction ? spec.state : view.state.update(spec).state;
    },
    apply(spec) {
      view.dispatch(spec);
    },
    toggle(active) {
      view.apply(review.toggle(view.state, active, true, false));
    },
    get chunks() {
      return review.chunks(view.state);
    },
    get text() {
      return view.state.doc.toString();
    },
    get baseline() {
      return view.state.field(review.baseline).toString();
    }
  };
  view.apply(review.start(original));
  view.toggle(true);
  return view;
}

// Without a DOM, use the merge view's real block decorations for lineBlockAt.
function foldedBlocks(state) {
  const blocks = [];
  for (const set of state.facet(cm.view.EditorView.decorations)) {
    if (typeof set === 'function') continue;
    set.between(0, state.doc.length, (from, to, value) => {
      if (value.spec.block && from < to) blocks.push({ from, to, widget: value.spec.widget });
    });
  }
  return blocks;
}

function find(v, search) {
  const query = new cm.search.SearchQuery({ search, literal: true });
  v.apply({ effects: cm.search.setSearchQuery.of(query) });
  return findMatches(v.state);
}

test('Find navigates through real review folds, leaving unrelated folds and review decisions alone', () => {
  const gap = 'Unchanged text.\n'.repeat(15);
  const original = gap + 'Needle\n' + gap + 'Original.\n' + gap + 'needle\n' + gap;
  const draft = original.replace('Original.', 'New wording.');
  const v = session(original, draft, true);
  v.lineBlockAt = (pos) => foldedBlocks(v.state).find((b) => b.from <= pos && pos <= b.to) ?? {};
  const matches = find(v, 'needle');
  assert.equal(foldedBlocks(v.state).length, 2);
  assert.equal(matches.count(v.state.selection.main), '2 matches');
  matches.jump(v, 0);
  assert.equal(v.state.selection.main.from, draft.indexOf('Needle'));
  assert.equal(matches.count(v.state.selection.main), '1 of 2');
  assert.equal(foldedBlocks(v.state).length, 1);
  matches.jump(v, -1);
  assert.equal(v.state.selection.main.from, draft.lastIndexOf('needle'));
  assert.equal(matches.count(v.state.selection.main), '2 of 2');
  assert.equal(foldedBlocks(v.state).length, 0);
  matches.jump(v, 1);
  assert.equal(v.state.selection.main.from, draft.indexOf('Needle'));
  assert.equal(v.chunks.length, 1);
  assert.equal(v.baseline, original);
  assert.equal(v.text, draft);
  assert.equal(cm.commands.undoDepth(v.state), 0);
});

test('Find includes unsaved source and literal TeX, excluding deleted review text', () => {
  const v = session('Obsolete.\n', 'Now $\\theta_t$.\n');
  v.apply({ changes: { from: 0, insert: 'Unsaved. ' } });
  assert.equal(find(v, 'obsolete').count(v.state.selection.main), 'No matches');
  assert.equal(find(v, 'unsaved').count(v.state.selection.main), '1 match');
  assert.equal(find(v, '\\theta_t').count(v.state.selection.main), '1 match');
  assert.ok(find(v, '').empty);
});

test('a deleted paragraph can be kept, rewritten or restored, with undo and redo', () => {
  const before = 'First.\n\nDeleted text.\n\nLast.\n';
  const draft = 'First.\n\nLast.\n';
  for (const action of ['keep', 'rewrite', 'restore']) {
    const v = session(before, draft);
    const [chunk] = v.chunks;
    const passage = review.passage(v.state, chunk);
    assert.equal(passage.after, '');
    const box = review.rewriteText(passage.before, passage.after);
    assert.equal(box.text, 'Deleted text.');
    v.apply(review.resolve(v.state, chunk, action, box.wrap('My wording.')));
    const expected = {
      keep: draft,
      rewrite: before.replace('Deleted text.', 'My wording.'),
      restore: before
    };
    assert.equal(v.text, expected[action]);
    assert.equal(v.baseline, v.text);
    assert.equal(v.chunks.length, 0);
    v.toggle(false);
    assert.ok(cm.commands.undo(v));
    v.toggle(true);
    assert.equal(v.text, draft);
    assert.equal(v.baseline, before);
    assert.equal(v.chunks.length, 1);
    assert.ok(cm.commands.redo(v));
    assert.equal(v.text, expected[action]);
    assert.equal(v.chunks.length, 0);
  }
});

test('Rewrite leaves a following paragraph with a shared prefix intact', () => {
  for (const [lead, added, next] of [
    ['Intro.\n\n', 'The point is here.\n\n', 'There is more.\n'],
    ['', 'A comment.\n\n', 'Another paragraph.'],
    ['One.\n', 'Two.\n', 'Three.\n'],
    ['Intro.\n\n', 'One\n\n', 'One more.\n']
  ]) {
    const longer = lead + added + next,
      shorter = lead + next;
    for (const [before, draft] of [
      [longer, shorter],
      [shorter, longer]
    ]) {
      const v = session(before, draft);
      assert.equal(v.chunks.length, 1);
      const [chunk] = v.chunks;
      const change = review.passage(v.state, chunk);
      assert.equal(change.before, before === longer ? added : '');
      assert.equal(change.after, draft === longer ? added : '');
      const box = review.rewriteText(change.before, change.after);
      assert.equal(box.text, added.trimEnd());
      v.apply(review.resolve(v.state, chunk, 'rewrite', box.wrap('New text.')));
      assert.equal(v.text, longer.replace(box.text, 'New text.'));
      assert.equal(v.baseline, v.text);
      assert.equal(v.chunks.length, 0);
      assert.ok(cm.commands.undo(v));
      assert.equal(v.text, draft);
      assert.equal(v.baseline, before);
    }
  }
});

test('a correction and a later addition stay independent across editing and folding', () => {
  const gap = '\n\n' + 'Some unchanged text.\n\n'.repeat(25);
  const original = 'The smae point.' + gap + 'End.';
  const draft = 'The same point.' + gap + 'New.\n\nEnd.';
  const v = session(original, draft);
  assert.equal(v.chunks.length, 2);
  const [initial, stale] = v.chunks;
  const typo = review.passage(v.state, initial);
  assert.equal(typo.before, 'smae');
  assert.equal(typo.after, 'same');
  v.apply(review.resolve(v.state, initial, 'keep'));
  assert.equal(v.text, draft);
  v.toggle(false);
  v.apply({ changes: { from: 0, insert: 'Start. ' } });
  v.toggle(true);
  assert.equal(review.resolve(v.state, stale, 'restore'), null);
  assert.equal(v.chunks.length, 2);
  v.apply(review.resolve(v.state, v.chunks[1], 'restore'));
  assert.equal(v.text, 'Start. ' + original.replace('smae', 'same'));
  assert.equal(v.chunks.length, 1);
});

test('restoration preserves whitespace, inline punctuation, Unicode and final newlines', () => {
  for (const [before, after] of [
    ['A short word.', 'A word.'],
    ['one\ntwo', 'one'],
    ['one', 'one\ntwo'],
    ['x\n', 'x'],
    ['x', 'x\n'],
    ['', 'first'],
    ['first', ''],
    ['a\nlong paragraph', 'a long\nparagraph'],
    ['α ≤ β.', 'α < β!'],
    ['~~~{r}\n  x = 1\n~~~\n', '~~~{r}\nx = 1\n~~~\n']
  ]) {
    const v = session(before, after);
    assert.equal(v.chunks.length, 1);
    v.apply(review.resolve(v.state, v.chunks[0], 'restore'));
    assert.equal(v.text, before);
    assert.equal(v.chunks.length, 0);
  }
  const v = session('a', 'b', true);
  assert.equal(review.resolve(v.state, v.chunks[0], 'restore'), null);
});

test('undo and redo target the comparison that accepted a deletion or rewrite', () => {
  const git = 'Intro.\n\nEnd.';
  const saved = 'Intro.\n\nMy paragraph.\n\nEnd.';
  for (const action of ['keep', 'rewrite']) {
    const v = session(git, saved);
    const switchTo = (key, doc) => {
      v.apply(review.compare(key, doc));
      v.toggle(true);
    };
    switchTo('checkpoint', v.state.doc);
    v.apply({ changes: { from: 0, to: saved.length, insert: git } });
    const passage = review.passage(v.state, v.chunks[0]);
    const replacement = review.rewriteText(passage.before, '').wrap('My rewrite.');
    v.apply(review.resolve(v.state, v.chunks[0], action, replacement));
    const revised = action === 'keep' ? git : saved.replace('My paragraph.', 'My rewrite.');
    assert.equal(v.text, revised);
    assert.equal(v.chunks.length, 0);

    switchTo('file');
    assert.equal(v.text, revised);
    assert.equal(v.baseline, git);
    assert.ok(cm.commands.undo(v));
    assert.equal(v.text, git);
    assert.equal(v.baseline, git);
    assert.equal(v.chunks.length, 0);
    switchTo('checkpoint');
    assert.equal(v.baseline, saved);
    assert.equal(v.chunks.length, 1);
    assert.ok(cm.commands.redo(v));
    assert.equal(v.text, revised);
    assert.equal(v.chunks.length, 0);

    // A replacement can exactly match the previous resolved comparison.
    // Undo may change the draft but must never resurrect that comparison.
    switchTo('checkpoint', v.state.doc);
    assert.ok(cm.commands.undo(v));
    assert.equal(v.text, git);
    assert.equal(v.baseline, revised);
    assert.equal(v.chunks.length, action === 'keep' ? 0 : 1);
  }
});
