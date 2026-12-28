// Keep the review baseline separate from the document and from the last save.
// Keep moves only the baseline. Restore changes only the draft. Rewrite does both.
const review = (() => {
  const { StateField, ChangeSet, Compartment, Text } = cm.state;
  const { updateOriginalDoc, getChunks, unifiedMergeView } = cm.merge;
  const { invertedEffects, isolateHistory } = cm.commands;
  const mode = new Compartment();
  const baseline = StateField.define({
    create: () => null,
    update: (doc, tr) => tr.effects.find((e) => e.is(updateOriginalDoc))?.value.doc ?? doc
  });
  const extensions = [
    mode.of([]),
    baseline,
    // Keep and Rewrite must undo even when the review decorations are hidden.
    invertedEffects.of((tr) => {
      const effect = tr.effects.find((e) => e.is(updateOriginalDoc));
      const doc = tr.startState.field(baseline);
      return effect && doc
        ? [updateOriginalDoc.of({ doc, changes: effect.value.changes.invert(doc) })]
        : [];
    })
  ];

  function startReview(original) {
    const doc = Text.of(original.split(/\r?\n/));
    return {
      effects: updateOriginalDoc.of({ doc, changes: ChangeSet.empty(doc.length) }),
      annotations: cm.state.Transaction.addToHistory.of(false)
    };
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

  function resolve(state, chunk, action, rewrite) {
    if (state.readOnly || !chunks(state).includes(chunk)) return null;
    const { a, endA, b, endB, before, after } = passage(state, chunk);
    const doc = state.field(baseline);
    const result = { annotations: isolateHistory.of('full'), userEvent: 'review.' + action };
    if (action !== 'restore') {
      const insert = action === 'keep' ? after : rewrite;
      const changes = ChangeSet.of({ from: a, to: endA, insert }, doc.length);
      result.effects = updateOriginalDoc.of({ doc: changes.apply(doc), changes });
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
    toggle,
    chunks,
    passage,
    rewriteText,
    resolve,
    baseline
  };
})();
