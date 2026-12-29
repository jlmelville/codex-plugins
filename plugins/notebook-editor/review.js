// Each comparison has its own working copy of the original. Keep updates that
// copy, Restore changes the draft and Rewrite does both. The draft has one
// undo history even when the comparison changes or Review is hidden.
const review = (() => {
  const { StateField, StateEffect, EditorState, ChangeSet, Compartment, Text } = cm.state;
  const { updateOriginalDoc, getChunks, unifiedMergeView } = cm.merge;
  const { invertedEffects, isolateHistory } = cm.commands;
  const mode = new Compartment();
  const select = StateEffect.define();
  const revise = StateEffect.define();

  // An old undo entry can belong to a checkpoint that has since been replaced.
  // Match its exact version, even when two originals have identical text.
  function revision(tr) {
    const edit = tr.effects.find((e) => e.is(revise))?.value;
    return edit && tr.startState.field(comparisons)[edit.key] === edit.before ? edit : null;
  }

  const comparisons = StateField.define({
    create: () => ({}),
    update(value, tr) {
      const choice = tr.effects.find((e) => e.is(select))?.value;
      if (choice) {
        const { key, doc } = choice;
        return { ...value, active: key, [key]: doc ? { doc } : value[key] };
      }
      const edit = revision(tr);
      return edit ? { ...value, [edit.key]: edit.after } : value;
    }
  });

  const baseline = StateField.define({
    create: () => null,
    update(_, tr) {
      const refs = tr.state.field(comparisons);
      return refs[refs.active]?.doc ?? null;
    }
  });
  const extensions = [
    mode.of([]),
    comparisons,
    baseline,
    // Only the active comparison feeds CodeMirror's unified diff. Undoing
    // a decision in the other comparison still updates its stored version.
    EditorState.transactionExtender.of((tr) => {
      const edit = revision(tr);
      if (!edit || tr.startState.field(comparisons).active !== edit.key) return null;
      return { effects: updateOriginalDoc.of({ doc: edit.after.doc, changes: edit.changes }) };
    }),
    invertedEffects.of((tr) => {
      const edit = revision(tr);
      if (!edit) return [];
      const { key, before, after, changes } = edit;
      return [
        revise.of({ key, before: after, after: before, changes: changes.invert(before.doc) })
      ];
    })
  ];

  // Remove the merge view before rebuilding it against a different original.
  // Its incremental chunk positions only apply to the previous original.
  function compare(key, doc) {
    return {
      effects: [mode.reconfigure([]), select.of({ key, doc })],
      annotations: [cm.state.Transaction.addToHistory.of(false), isolateHistory.of('full')]
    };
  }

  function startReview(original) {
    return compare('file', Text.of(original.split(/\r?\n/)));
  }

  // A character diff can match "The" in a deleted line against "There"
  // on the next line. Shift a pure insertion or deletion back to the line
  // start only when that preserves the text and stays clear of earlier edits.
  function alignLine(change, a, b, start = 0) {
    const { fromA, toA, fromB, toB } = change;
    if (fromA !== toA && fromB !== toB) return change;
    const line = a.lastIndexOf('\n', fromA - 1) + 1;
    if (line < start || line >= fromA) return change;
    const prefix = '\n' + a.slice(line, fromA);
    if (!(fromA === toA ? b.endsWith(prefix, toB) : a.endsWith(prefix, toA))) return change;
    const shift = fromA - line;
    return new cm.merge.Change(line, toA - shift, fromB - shift, toB - shift);
  }

  // Extend character-level corrections to readable words, retaining exact
  // source offsets. Never normalise whitespace in Markdown, math or R chunks.
  function wordDiff(a, b) {
    const ranges = cm.merge.diff(a, b, { scanLimit: 1000, timeout: 80 });
    const word = (c) => c && /[\p{L}\p{M}\p{N}_]/u.test(c);
    let start = 0;
    return ranges.map((range, i) => {
      let { fromA, toA, fromB, toB } = alignLine(range, a, b, start);
      const limit = ranges[i + 1]?.fromA ?? a.length;
      if (word(a[fromA]) || word(b[fromB])) {
        while (fromA > start && word(a[fromA - 1])) {
          fromA--;
          fromB--;
        }
      }
      if (word(a[toA - 1]) || word(b[toB - 1])) {
        while (toA < limit && word(a[toA])) {
          toA++;
          toB++;
        }
      }
      start = toA;
      return new cm.merge.Change(fromA, toA, fromB, toB);
    });
  }

  function toggle(state, enabled, compact, controls) {
    const original = state.field(baseline);
    const extension = enabled
      ? unifiedMergeView({
          original,
          allowInlineDiffs: true,
          syntaxHighlightDeletions: false,
          gutter: false,
          mergeControls: state.readOnly ? false : controls,
          diffConfig: { override: wordDiff },
          collapseUnchanged:
            compact && !original.eq(state.doc) ? { margin: 4, minSize: 6 } : undefined
        })
      : [];
    return { effects: mode.reconfigure(extension) };
  }

  // The merge view (and its chunks) may be hidden or showing another
  // comparison. Match the draft against the decisions in the named one.
  function matches(state, key) {
    return state.field(comparisons)[key]?.doc.eq(state.doc) ?? false;
  }

  function chunks(state) {
    return getChunks(state)?.chunks ?? [];
  }

  function passage(state, chunk) {
    // CodeMirror chunks include surrounding lines and can extend past EOF.
    // Work on the actual changed characters, even for deletion of the final line.
    const original = state.field(baseline);
    let first = chunk.changes[0],
      last = chunk.changes.at(-1);
    // CodeMirror may shift a whole line again for display if the next line
    // repeats it verbatim as a prefix. Keep the action on the original line.
    if (first === last && first.fromA > 0) {
      first = last = alignLine(
        first,
        original.sliceString(chunk.fromA, chunk.fromA + first.toA),
        state.sliceDoc(chunk.fromB, chunk.fromB + first.toB)
      );
    }
    const a = chunk.fromA + first.fromA,
      b = chunk.fromB + first.fromB;
    const endA = chunk.fromA + last.toA,
      endB = chunk.fromB + last.toB;
    const before = original.sliceString(a, endA);
    const after = state.sliceDoc(b, endB);
    return { a, b, endA, endB, before, after };
  }

  function rewriteText(before, after) {
    // Keep separators outside the text box, including blank lines around a
    // deleted paragraph. A cancelled rewrite never changes the document.
    const seed = after || before;
    const leading = seed.match(/^\s*/)[0];
    const trailing = seed.slice(leading.length).match(/\s*$/)[0];
    return {
      text: seed.slice(leading.length, seed.length - trailing.length),
      offset: leading.length,
      wrap: (text) => leading + text + trailing
    };
  }

  // Each editor supplies its own syntax highlighting and review decision.
  // Keep the original passage inert, even when reviewing HTML source.
  function openRewrite(state, chunk, fragment, keep, suffix = '') {
    const dialog = document.querySelector('#rewrite');
    const original = document.querySelector('#rewriteOriginal');
    const apply = document.querySelector('#applyRewrite');
    const cancel = document.querySelector('#cancelRewrite');
    const { a, b, before, after } = passage(state, chunk);
    const title = !after
      ? document.querySelector('#compare').value === 'disk'
        ? 'Rewrite disk text'
        : 'Rewrite deleted text'
      : before
        ? 'Rewrite change'
        : 'Rewrite addition';
    document.querySelector('#rewriteTitle').textContent = title + suffix;
    original.hidden = !before || !after;
    original.textContent = original.hidden ? '' : 'Original\n' + before;

    const { text, offset, wrap } = rewriteText(before, after);
    const doc = after ? state.doc : state.field(baseline);
    const from = (after ? b : a) + offset;
    const box = new cm.view.EditorView({
      parent: document.querySelector('#rewriteText'),
      doc: text,
      extensions: [
        cm.view.EditorView.contentAttributes.of({
          'aria-label': title,
          tabindex: '0',
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
          autocomplete: 'off'
        }),
        cm.view.EditorView.lineWrapping,
        cm.commands.history(),
        cm.view.keymap.of([...cm.commands.historyKeymap, ...cm.commands.standardKeymap]),
        fragment(doc, from, from + text.length),
        cm.view.EditorView.updateListener.of((change) => {
          if (change.docChanged) apply.disabled = !change.state.doc.toString().trim();
        })
      ]
    });
    apply.disabled = !text.trim();
    apply.onclick = () => {
      const value = box.state.doc.toString();
      dialog.close();
      keep(wrap(value));
    };
    cancel.onclick = () => dialog.close();
    function shortcut(event) {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        apply.click();
      }
    }
    dialog.addEventListener('keydown', shortcut, true);
    dialog.onclose = () => {
      dialog.removeEventListener('keydown', shortcut, true);
      apply.onclick = cancel.onclick = dialog.onclose = null;
      original.textContent = '';
      box.destroy();
    };
    dialog.showModal();
    box.focus();
  }

  function resolve(state, chunk, action, rewrite) {
    if (state.readOnly || !chunks(state).includes(chunk)) return null;
    const { a, endA, b, endB, before, after } = passage(state, chunk);
    const doc = state.field(baseline);
    const result = { annotations: isolateHistory.of('full'), userEvent: 'review.' + action };
    if (action !== 'restore') {
      const insert = action === 'keep' ? after : rewrite;
      const changes = ChangeSet.of({ from: a, to: endA, insert }, doc.length);
      const refs = state.field(comparisons);
      const key = refs.active;
      const next = { doc: changes.apply(doc) };
      result.effects = revise.of({ key, before: refs[key], after: next, changes });
    }
    if (action !== 'keep') {
      const insert = action === 'restore' ? before : rewrite;
      result.changes = { from: b, to: endB, insert };
      result.selection = { anchor: b + insert.length };
    }
    return result;
  }
  return {
    extensions,
    start: startReview,
    compare,
    toggle,
    matches,
    chunks,
    passage,
    rewriteText,
    openRewrite,
    resolve,
    baseline
  };
})();

// Buttons are built by CodeMirror before they have a document position.
// Label the mounted ones after layout, including newly scrolled-in passages.
function labelChanges(editor) {
  const byStart = new Map(review.chunks(editor.state).map((chunk) => [chunk.fromB, chunk]));
  for (const row of editor.dom.querySelectorAll('.cm-chunkButtons')) {
    const chunk = byStart.get(editor.posAtDOM(row));
    if (!chunk) continue;
    const { before, after, b } = review.passage(editor.state, chunk);
    const [kind, keep, restore] = passageLabels(before, after);
    const label = kind + ' · L' + editor.state.doc.lineAt(b).number;
    const marker = row.querySelector('small');
    if (!marker || marker.textContent === label) continue;
    marker.textContent = label;
    row.querySelector('[data-action=keep]').textContent = keep;
    row.querySelector('[data-action=restore]').textContent = restore;
  }
}

function passageLabels(before, after) {
  if (document.querySelector('#compare').value === 'disk') {
    const kind = !after ? 'Disk only' : !before ? 'Draft only' : 'Disk → draft';
    return [kind, 'Keep my text', 'Use disk text'];
  }
  if (!after) return ['Deletion', 'Keep deletion', 'Restore original'];
  if (!before) return ['Addition', 'Keep', 'Remove addition'];
  return ['Change', 'Keep', 'Restore original'];
}
