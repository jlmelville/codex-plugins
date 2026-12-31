// Cell histories stay independent for normal edits. Carry the same batch
// identity through CodeMirror's undo/redo stack in each affected cell.
const replacementHistory = cm.commands.invertedEffects.of((tr) =>
  tr.effects.filter((effect) => effect.is(replacementGroup))
);

function groupOf(tr) {
  return tr?.effects.find((e) => e.is(replacementGroup))?.value;
}

function dispatchCellEdits(transactions, view) {
  const tr = transactions[0];
  const notice = $('#historyNote');
  if (tr?.docChanged) notice.hidden = true;
  const batch = groupOf(tr);
  if (!batch || (!tr.isUserEvent('undo') && !tr.isUserEvent('redo'))) {
    view.update(transactions);
    return;
  }
  const command = tr.isUserEvent('undo') ? cm.commands.undo : cm.commands.redo;
  // Prepare every sibling before changing anything. The same depth or
  // identical text would not prove it was the same edit after a history fork.
  const prepared = new Map();
  for (const cell of batch) {
    if (cell.view === view) continue;
    command({ state: cell.view.state, dispatch: (other) => prepared.set(cell.view, other) });
    if (groupOf(prepared.get(cell.view)) !== batch) {
      notice.textContent =
        'Cannot undo or redo the whole replacement. Check newer edits in cell ' +
        (cell.index + 1) +
        '.';
      notice.hidden = false;
      return;
    }
  }
  for (const [other, transaction] of prepared) other.update([transaction]);
  view.update(transactions);
}

// eslint-disable-next-line max-lines-per-function -- Per-tab scope for the nested handlers.
function mountNotebook(reveal, call) {
  const button = $('#review'),
    bar = $('#reviewBar'),
    compact = $('#compact');
  const panel = $('#structural'),
    structure = $('#structure');
  const comparison = $('#compare');
  const expanded = new Set();
  let undoOrder = [],
    lastEdited;
  let started = false,
    updating = false;

  const list = reviewPanel.mount(
    () => Array.from(cells.values()),
    () => activeCell,
    reveal
  );
  const { jump } = list;

  function fold() {
    const enabled = !bar.hidden && compact.checked;
    for (const item of document.querySelectorAll('#cells .fold')) item.remove();
    let group = [];
    function flush() {
      if (!group.length) return;
      const run = group;
      group = [];
      const toggle = document.createElement('button');
      toggle.className = 'fold';
      toggle.textContent =
        'Show ' + run.length + ' unchanged Markdown ' + (run.length === 1 ? 'cell' : 'cells');
      toggle.onclick = () => {
        for (const item of run) expanded.add(item);
        fold();
      };
      run[0].row.before(toggle);
    }
    for (const cell of cells.values()) {
      cell.row.hidden =
        enabled &&
        !expanded.has(cell) &&
        !(comparison.value === 'file' && cell.added) &&
        !review.chunks(cell.view.state).length;
      if (cell.row.hidden) group.push(cell);
      else flush();
    }
    flush();
  }
  function expose(cell) {
    if (!cell.row.hidden) return;
    expanded.add(cell);
    fold();
  }

  function count(reset = false) {
    const entries = list.refresh(reset);
    const locked = entries.filter(({ source }) => source.view.state.readOnly).length;
    const pending = entries.length - locked;
    const labels = [];
    if (pending) labels.push(pending + ' left');
    if (locked) labels.push(locked + ' read-only ' + (locked === 1 ? 'difference' : 'differences'));
    $('#remaining').textContent = labels.join(' · ') || 'No pending edits';
    $('#undo').disabled = !undoOrder.length;
    const latest = undoOrder.at(-1);
    $('#undo').title = latest?.batch
      ? 'Undo replacement across ' + latest.batch.length + ' cells'
      : latest
        ? 'Undo in cell ' + (latest.cell.index + 1)
        : 'Nothing to undo';
  }

  function cellHistory(cell) {
    // Rapid A → B → A typing must leave three separate groups for toolbar Undo.
    return editHistory({ joinToEvent: (_, adjacent) => adjacent && lastEdited === cell });
  }

  function trackUndo(cell, tr) {
    const depth = cm.commands.undoDepth(tr.state);
    const prior = cm.commands.undoDepth(tr.startState);
    if (depth === prior) return false;
    if (tr.isUserEvent('undo')) {
      const index = undoOrder.findLastIndex((entry) => entry.cell === cell);
      if (index >= 0) undoOrder.splice(index, 1);
      lastEdited = null;
    } else {
      // A new group (including Redo) can evict several of this cell's
      // oldest groups at once. Use the retained depth, not a fixed limit.
      if (depth < prior) {
        let evicted = prior + 1 - depth;
        undoOrder = undoOrder.filter((entry) => entry.cell !== cell || evicted-- <= 0);
      }
      undoOrder.push({ cell, batch: groupOf(tr) });
      lastEdited = cell;
    }
    return true;
  }
  function trackHistory(cell, change) {
    let historyChanged = false;
    for (const tr of change.transactions) {
      if (trackUndo(cell, tr)) historyChanged = true;
    }
    return historyChanged;
  }

  function onEdit(cell, change) {
    const historyChanged = trackHistory(cell, change);
    if (bar.hidden || updating) return;
    if (change.selectionSet || change.focusChanged) list.locate();
    if (change.transactions.length || change.viewportChanged) labelChanges(cell.view);
    if (change.docChanged || historyChanged) {
      count();
      if (compact.checked) updateFold(cell, change);
    }
  }

  function updateFold(cell, change) {
    // A batch or its redo can edit a folded cell without focusing it.
    if (review.chunks(change.state).length) {
      if (cell.row.hidden) fold();
    } else if (!expanded.has(cell)) {
      // Keep a cell visible when the writer types it back to its original text.
      if (change.view.hasFocus) expanded.add(cell);
      else fold();
    }
  }

  function decide(cell, chunk, action, text) {
    const transaction = review.resolve(cell.view.state, chunk, action, text);
    if (!transaction) return;
    activeCell = cell;
    cell.view.dispatch(transaction);
    if (compact.checked && !review.chunks(cell.view.state).length) {
      expanded.delete(cell);
      fold();
      if (cell.row.hidden && jump(1)) return;
    }
    if (!cell.row.hidden) cell.view.focus();
    else $('#undo').focus();
  }

  function controls(cell, type) {
    return passageControls(
      cell.view,
      type,
      rmdSyntax.fragment,
      (...args) => decide(cell, ...args),
      cell.index + 1
    );
  }

  let removedCells = [];
  function cellChanges({ added, removed }) {
    removedCells = removed;
    const total = added.length + removed.length;
    if (!total) return;
    structure.hidden = false;
    structure.textContent = total + (total === 1 ? ' cell change' : ' cell changes');
    panel.append('Review compares new Markdown cells with their initial text.');
    for (const index of added) {
      const cell = cells.get(index);
      cell.added = true;
      const note = document.createElement('span');
      note.className = 'new-cell';
      note.textContent = 'New Markdown cell';
      cell.row.append(note);
      const link = document.createElement('button');
      link.textContent = 'New Markdown cell ' + (index + 1);
      link.onclick = () => reveal(cell);
      panel.append(link);
    }
    for (const old of removed) {
      const code = document.createElement('pre');
      code.textContent = old.text;
      panel.append('\nRemoved Markdown cell ' + (old.index + 1) + ' in Git order', code);
    }
  }
  function arranged(inserted) {
    if (!started) return;
    for (const cell of inserted) {
      cell.added = true;
      cell.view.dispatch(review.start(cell.opened));
      if (comparison.querySelector('[value=checkpoint]')) {
        cell.view.dispatch(review.compare('checkpoint', cm.state.Text.empty));
        cell.view.dispatch(review.compare(comparison.value));
      }
    }
    panel.replaceChildren();
    for (const tag of document.querySelectorAll('#cells .new-cell')) tag.remove();
    const added = Array.from(cells.values())
      .filter((cell) => cell.added)
      .map((cell) => cell.index);
    cellChanges({ added, removed: removedCells });
  }
  structure.onclick = () => {
    panel.hidden = !panel.hidden;
    structure.setAttribute('aria-expanded', String(!panel.hidden));
  };

  async function prepare(version) {
    if (started) return;
    let data;
    const compare = comparison.options[0];
    try {
      data = await call('review_notebook', { revision: version });
      compare.textContent = 'Git · ' + data.revision.slice(0, 8);
      compare.title = 'Markdown in matching cells at the start of review';
      cellChanges(data);
    } catch (error) {
      compare.textContent = 'Text at open · No Git version';
      compare.title = error.message;
    }
    const originals = new Map(data?.originals.map((item) => [item.index, item.text]));
    let changed = false;
    for (const cell of cells.values()) {
      const text = (originals.get(cell.index) ?? cell.opened).replace(/\r\n?/g, '\n');
      if (text !== cell.view.state.doc.toString()) changed = true;
      cell.view.dispatch(review.start(text));
    }
    compact.checked = changed || !!data?.added.length;
    started = true;
  }

  function show(enabled, reset = true) {
    updating = true;
    bar.hidden = !enabled;
    button.setAttribute('aria-pressed', String(enabled));
    const git = comparison.value === 'file';
    structure.hidden = !git || !structure.textContent;
    document.body.classList.toggle('show-structure', enabled && git);
    if ((!enabled || !git) && !panel.hidden) structure.click();
    expanded.clear();
    for (const cell of cells.values()) {
      const view = cell.view;
      view.dispatch(
        review.toggle(view.state, enabled, compact.checked, (type) => controls(cell, type))
      );
      if (enabled) labelChanges(cell.view);
    }
    updating = false;
    fold();
    if (enabled) count(reset);
    else list.close();
    if (enabled && compact.checked) jump(0);
  }

  // A comparison lives in each cell's own CodeMirror history. Switching
  // views must never turn a hidden difference into a decision.
  function select(key, original) {
    updating = true;
    comparison.value = key;
    comparison.disabled = comparison.options.length === 1;
    for (const cell of cells.values()) {
      cell.view.dispatch(review.compare(key, original?.(cell)));
    }
    updating = false;
  }

  comparison.onchange = () => {
    select(comparison.value);
    show(true);
  };
  const mark = $('#checkpoint');
  mark.onclick = () => {
    if (mark.disabled) return;
    if (!comparison.querySelector('[value=checkpoint]')) {
      comparison.add(new Option('Checkpoint · this tab', 'checkpoint'));
      mark.textContent = 'Replace checkpoint';
    }
    select('checkpoint', (cell) => cell.view.state.doc);
    compact.checked = false;
    show(true);
  };

  function showDisk(fresh = false) {
    if (!comparison.querySelector('[value=disk]')) {
      comparison.add(new Option('Disk · at last read', 'disk'));
    }
    select('disk', fresh ? (cell) => cm.state.Text.of(cell.saved.split('\n')) : undefined);
    show(true);
    if (!compact.checked) jump(0);
  }

  function leaveDisk(reloading = false) {
    const selected = comparison.value === 'disk';
    comparison.querySelector('[value=disk]')?.remove();
    comparison.disabled = comparison.options.length === 1;
    if (selected || reloading) {
      select(comparison.querySelector('[value=checkpoint]') ? 'checkpoint' : 'file');
      show(reloading || !bar.hidden);
    }
  }

  button.onclick = async () => {
    if (!started) {
      button.disabled = true;
      try {
        await prepare(revision);
      } finally {
        button.disabled = false;
      }
    }
    show(bar.hidden);
  };
  compact.onchange = () => show(true, false);
  $('#undo').onclick = () => {
    const cell = undoOrder.at(-1)?.cell;
    if (cell && cm.commands.undo(cell.view)) reveal(cell, cell.view.state.selection.main.head);
  };
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || document.querySelector('dialog[open]')) return;
      handleCellJump(event);
    },
    true
  );
  function handleCellJump(event) {
    if (
      event.ctrlKey &&
      (event.key === 'Home' || event.key === 'End') &&
      event.target.closest('#cells')
    ) {
      event.preventDefault();
      const last = event.key === 'End';
      const cell = Array.from(cells.values()).at(last ? -1 : 0);
      if (cell) reveal(cell, last ? cell.view.state.doc.length : 0);
    }
  }
  function retain(kept) {
    undoOrder = undoOrder.filter((entry) => kept.has(entry.cell));
    if (!kept.has(lastEdited)) lastEdited = null;
  }
  return { retain, cellHistory, onEdit, expose, prepare, showDisk, leaveDisk, arranged };
}
