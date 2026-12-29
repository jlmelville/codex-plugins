// eslint-disable-next-line max-lines-per-function -- Per-tab scope for the nested handlers.
function mountNotebook(reveal, call) {
  const button = $('#review'),
    bar = $('#reviewBar'),
    compact = $('#compact');
  const dialog = $('#rewrite'),
    panel = $('#structural'),
    structure = $('#structure');
  const comparison = $('#compare');
  const expanded = new Set();
  let undoOrder = [],
    lastEdited;
  let started = false,
    updating = false;

  function changes() {
    return Array.from(cells.values()).flatMap((cell) =>
      review.chunks(cell.view.state).map((chunk) => ({ cell, chunk }))
    );
  }

  function jump(direction) {
    const list = changes();
    if (!list.length) return;
    const index = activeCell?.index ?? -1,
      pos = activeCell?.view.state.selection.main.head ?? -1;
    const target =
      direction < 0
        ? (list.findLast(
            (t) => t.cell.index < index || (t.cell.index === index && t.chunk.fromB < pos)
          ) ?? list.at(-1))
        : direction > 0
          ? (list.find(
              (t) => t.cell.index > index || (t.cell.index === index && t.chunk.fromB > pos)
            ) ?? list[0])
          : list[0];
    reveal(target.cell, target.chunk.fromB);
  }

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

  function count() {
    const list = changes();
    const locked = list.filter(({ cell }) => cell.view.state.readOnly).length;
    const pending = list.length - locked;
    const labels = [];
    if (pending) labels.push(pending + ' left');
    if (locked) labels.push(locked + ' read-only ' + (locked === 1 ? 'difference' : 'differences'));
    $('#remaining').textContent = labels.join(' · ') || 'No pending edits';
    $('#previous').disabled = $('#next').disabled = !list.length;
    $('#undo').disabled = !undoOrder.length;
    $('#undo').title = undoOrder.length
      ? 'Undo in cell ' + (undoOrder.at(-1).index + 1)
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
      const index = undoOrder.lastIndexOf(cell);
      if (index >= 0) undoOrder.splice(index, 1);
      lastEdited = null;
    } else {
      // A new group (including Redo) can evict several of this cell's
      // oldest groups at once. Use the retained depth, not a fixed limit.
      if (depth < prior) {
        let evicted = prior + 1 - depth;
        undoOrder = undoOrder.filter((entry) => entry !== cell || evicted-- <= 0);
      }
      undoOrder.push(cell);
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
    if (change.transactions.length || change.viewportChanged) labelChanges(cell.view);
    if (change.docChanged || historyChanged) {
      count();
      if (compact.checked && !review.chunks(change.state).length && !expanded.has(cell)) {
        // Keep a cell visible when the writer types it back to its original text.
        if (change.view.hasFocus) expanded.add(cell);
        else fold();
      }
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
      if (cell.row.hidden && changes().length) return jump(1);
    }
    if (!cell.row.hidden) cell.view.focus();
    else $('#undo').focus();
  }

  function editPassage(cell, chunk) {
    const state = cell.view.state;
    const { a, b, before, after } = review.passage(state, chunk);
    const title =
      !after && comparison.value === 'disk'
        ? 'Rewrite disk text'
        : !after
          ? 'Rewrite deleted text'
          : before
            ? 'Rewrite change'
            : 'Rewrite addition';
    $('#rewriteTitle').textContent = title + ' · Cell ' + (cell.index + 1);
    $('#rewriteOriginal').hidden = !before || !after;
    $('#rewriteOriginal').textContent = before ? 'Original\n' + before : '';
    const { text, offset, wrap } = review.rewriteText(before, after);
    const doc = after ? state.doc : state.field(review.baseline);
    const from = (after ? b : a) + offset;
    const apply = $('#applyRewrite');
    const box = new EditorView({
      parent: $('#rewriteText'),
      doc: text,
      extensions: [
        EditorView.contentAttributes.of({
          'aria-label': title,
          spellcheck: 'false',
          autocorrect: 'off'
        }),
        EditorView.lineWrapping,
        editHistory(),
        keymap.of([...historyKeymap, ...standardKeymap]),
        rmdSyntax.fragment(doc, from, from + text.length),
        EditorView.updateListener.of((tr) => {
          if (tr.docChanged) apply.disabled = !tr.state.doc.toString().trim();
        })
      ]
    });
    apply.disabled = !text.trim();
    apply.onclick = () => {
      const value = box.state.doc.toString();
      dialog.close();
      decide(cell, chunk, 'rewrite', wrap(value));
    };
    dialog.onclose = () => {
      apply.onclick = null;
      box.destroy();
    };
    dialog.showModal();
    box.focus();
  }
  $('#cancelRewrite').onclick = () => dialog.close();

  // CodeMirror creates the two control slots for each chunk. Resolve the
  // position on click because edits above a widget can move it.
  function controls(cell, type) {
    const editor = cell.view;
    const group = document.createElement('span');
    if (type === 'accept') group.append(document.createElement('small'));
    for (const action of type === 'accept' ? ['keep', 'rewrite'] : ['restore']) {
      const control = document.createElement('button');
      control.type = 'button';
      control.dataset.action = action;
      control.textContent = { keep: 'Keep', rewrite: 'Rewrite', restore: 'Restore original' }[
        action
      ];
      control.onclick = () => {
        const pos = editor.posAtDOM(control);
        const chunk = review.chunks(editor.state).find((c) => c.fromB === pos);
        if (!chunk) return;
        if (action === 'rewrite') editPassage(cell, chunk);
        else decide(cell, chunk, action);
      };
      group.append(control);
    }
    return group;
  }

  // Whole cells can be inspected here. Writing is confined to the existing
  // Markdown sources, including for a notebook whose structure has changed.
  function cellChanges({ added, removed }) {
    const total = added.length + removed.length;
    if (!total) return;
    structure.hidden = false;
    structure.textContent = total + (total === 1 ? ' cell change' : ' cell changes');
    panel.append('Cell structure is read only. New cells are compared with their text at open.');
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

  function show(enabled) {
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
    count();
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
  compact.onchange = () => show(true);
  $('#previous').onclick = () => jump(-1);
  $('#next').onclick = () => jump(1);
  $('#undo').onclick = () => {
    const cell = undoOrder.at(-1);
    if (cell && cm.commands.undo(cell.view)) reveal(cell, cell.view.state.selection.main.head);
  };
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || $('#zoom').open || $('#draftCopy').open) return;
      if (dialog.open) {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          $('#applyRewrite').click();
        }
      } else if (event.key === 'F7' && !bar.hidden) {
        event.preventDefault();
        jump(event.shiftKey ? -1 : 1);
      } else handleCellJump(event);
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
  return { cellHistory, onEdit, expose, prepare, showDisk, leaveDisk };
}
