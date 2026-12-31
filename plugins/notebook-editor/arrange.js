// Rows keep their original disk index until save. A move reuses its editor.
// A copy freezes just the text, leaving outputs and metadata in the notebook.
function copyRow(row) {
  const { cell, index, text, kind, editable, movable, outputs } = row;
  const source = { index, text, kind, editable, movable, outputs, op: row.op };
  if (cell) {
    source.text = cell.view.state.doc.toString();
    source.base = cell.saved;
  }
  if (row.op !== 'insert') source.op = 'copy';
  return source;
}

class CellPlan {
  past = [];
  future = [];
  clip = [];
  cutting = false;

  constructor(rows, index) {
    this.original = this.rows = rows;
    this.select(index);
  }

  select(index, range = false, toggle = false) {
    this.current = this.rows[index];
    if (!this.current) {
      this.selected = [];
      return;
    }
    if (range) {
      const start = this.rows.indexOf(this.anchor);
      this.selected = this.rows.slice(Math.min(start, index), Math.max(start, index) + 1);
      return;
    }
    this.anchor = this.current;
    if (!toggle) this.selected = [this.current];
    else {
      const group = new Set(this.selected);
      if (group.has(this.current) && group.size > 1) group.delete(this.current);
      else group.add(this.current);
      this.selected = this.rows.filter((row) => group.has(row));
      if (!group.has(this.current)) this.current = this.anchor = this.selected.at(-1);
    }
  }

  remember(cut) {
    this.cutting = cut;
    this.clip = cut ? [...this.selected] : this.selected.map(copyRow);
  }

  snapshot() {
    const { rows, selected, current, anchor } = this;
    return { rows, selected, current, anchor };
  }

  change(above, inserted, remove = []) {
    this.past.push(this.snapshot());
    this.future = [];
    const dest = above ? this.selected[0] : this.selected.at(-1);
    const at = this.rows.indexOf(dest) + (above ? 0 : 1);
    const omitted = new Set(remove);
    const keep = (row) => !omitted.has(row);
    const position = this.rows.slice(0, at).filter(keep).length;
    this.rows = this.rows.filter(keep);
    this.rows.splice(position, 0, ...inserted);
    this.selected = inserted;
    this.current = this.anchor = inserted[0];
  }

  paste(above) {
    const pasted = this.clip.map((row) => ({
      ...row,
      op: row.op === 'keep' ? 'move' : row.op
    }));
    this.change(above, pasted, this.cutting ? this.clip : []);
    if (this.cutting) this.clear();
  }

  insert(above) {
    this.change(above, [
      { op: 'insert', kind: 'markdown', text: '', editable: true, movable: true }
    ]);
  }

  clear() {
    this.clip = [];
    this.cutting = false;
  }

  undo(redo) {
    if (!this.cutting) {
      const [from, to] = redo ? [this.future, this.past] : [this.past, this.future];
      to.push(this.snapshot());
      Object.assign(this, from.pop());
    }
    this.clear();
  }
}

function planRow(row) {
  return row.op === 'insert'
    ? { op: row.op, text: row.cell.view.state.doc.toString() }
    : { op: row.op, index: row.index };
}

// The numbered button is the command target. Never bind letters on the page,
// in a CodeMirror surface or while composing text.
function cellKey(event) {
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && !['c', 'x', 'v', 'z', 'y'].includes(key)) return;
  return {
    c: 'copy',
    x: 'cut',
    v: event.shiftKey ? 'pasteBefore' : 'pasteAfter',
    a: 'insertBefore',
    b: 'addMarkdown',
    z: event.shiftKey ? 'redo' : 'undo',
    y: 'redo',
    arrowup: 'up',
    arrowdown: 'down',
    k: 'up',
    j: 'down',
    enter: 'edit',
    escape: 'escape'
  }[key];
}

function unavailable(plan) {
  return (
    $('#organize').disabled ||
    transferring ||
    document.querySelector('dialog[open]') ||
    (!plan && $('#review').disabled && cells.size)
  );
}

function openPlan(file, node, display) {
  const index = node
    ? Number(node.dataset.cell) - 1
    : ((activeCell ?? firstVisibleCell())?.index ?? 0);
  display.begin(node);
  const rows = file.data.cells.map((row) => ({
    ...row,
    op: 'keep',
    cell: cells.get(row.index),
    node: $('#cells').children[row.index]
  }));
  return new CellPlan(rows, index);
}

function showSelection(plan) {
  const selected = new Set(plan.selected);
  const cut = new Set(plan.cutting ? plan.clip : []);
  const protectedGroup = plan.selected.some((row) => !row.movable);
  const overlap = plan.selected.some((row) => cut.has(row));
  for (const row of plan.rows) {
    const node = row.node;
    node.classList.toggle('chosen', selected.has(row));
    node.classList.toggle('cut', cut.has(row));
    node.classList.toggle('current', row === plan.current);
    node.querySelector('.number').setAttribute('aria-pressed', String(selected.has(row)));
    node.querySelector('[data-action=cut]').disabled = selected.has(row)
      ? protectedGroup
      : !row.movable;
    for (const button of node.querySelectorAll('[data-action^=paste]')) {
      button.hidden = !plan.clip.length;
      button.disabled = selected.has(row) ? overlap : cut.has(row);
    }
  }
}

function showCommands(plan) {
  const { selected, clip, cutting, past, future } = plan;
  const summary = [selected.length + ' selected'];
  if (clip.length) summary.push(clip.length + (cutting ? ' to move' : ' copied'));
  if (past.length) summary.push('Undo until saved');
  $('#clipboardNote').textContent = summary.join(' · ');
  $('#undoCells').disabled = !cutting && !past.length;
  $('#redoCells').disabled = cutting || !future.length;
  const cancel = $('#cancelCells');
  cancel.textContent = past.length ? 'Discard arrangement' : 'Done';
  cancel.title = past.length
    ? 'Remove new and copied cells and restore the order. Edits to original cells stay in the draft.'
    : 'Return to the editor';
  showSelection(plan);
}

function exitEditing(event) {
  return (
    event.key === 'Escape' &&
    $('#findBar').hidden &&
    event.target.matches('.cell > .cm-editor .cm-content, summary')
  );
}

function bindCellKeys(select, run) {
  $('#cells').addEventListener('keydown', (event) => {
    if (
      event.isComposing ||
      event.altKey ||
      event.defaultPrevented ||
      document.querySelector('dialog[open]')
    )
      return;
    const button = event.target.closest('.number');
    if (!button) {
      if (!exitEditing(event)) return;
      event.preventDefault();
      select(event.target.closest('.entry'));
      return;
    }
    const action = cellKey(event);
    if (!action) return;
    if (!button.closest('.current')) select(button.closest('.entry'));
    event.preventDefault();
    if (!event.repeat || ['up', 'down'].includes(action)) run(action, event.shiftKey);
  });
}

function focusCell(row, edit = false) {
  if (!row) return;
  if (edit && row.cell) row.cell.view.focus();
  else if (edit) {
    const details = row.node.querySelector('details');
    details.open = !details.open;
    details.querySelector('summary').focus();
  } else row.node.querySelector('.number').focus();
}

function bindRows(select, run) {
  const list = $('#cells');
  list.addEventListener('click', (event) => {
    const button = event.target.closest('.number, .cell-tools button');
    if (!button) return;
    const action = button.dataset.action;
    select(button.closest('.entry'), event.shiftKey, event.metaKey || event.ctrlKey, !!action);
    if (action) run(action);
  });

  bindCellKeys(select, run);
}

// Keep the real editor rows mounted through selection. Only a structural change
// rearranges them. While staging, disk-based tools cannot use the new numbering.
function mountOrganizer(file, display) {
  const bar = $('#organizer'),
    button = $('#organize');
  let plan;
  function update() {
    showCommands(plan);
    file.update();
  }
  function select(node, range, toggle, keepGroup) {
    if (unavailable(plan)) return;
    if (!plan) {
      plan = openPlan(file, node, display);
      bar.hidden = false;
      button.setAttribute('aria-pressed', 'true');
    } else if (node) {
      const index = Number(node.dataset.cell) - 1;
      if (!keepGroup || !plan.selected.includes(plan.rows[index]))
        plan.select(index, range, toggle);
    }
    update();
    focusCell(plan.current);
  }
  function finish(result) {
    const chosen = plan.current;
    const rows = result ? plan.rows : plan.original;
    const focus = rows.find((row) => row.node === chosen?.node) ?? rows[0];
    const changed = plan.past.length > 0;
    plan = null;
    bar.hidden = true;
    button.setAttribute('aria-pressed', 'false');
    display.finish(rows, result, changed);
    if (focus?.node.hidden) button.focus();
    else focusCell(focus, !!focus?.cell);
  }
  function run(action, range) {
    if (!plan || transferring || (!plan.current && !['addMarkdown', 'redo'].includes(action)))
      return;
    if (action === 'edit') return focusCell(plan.current, true);
    if (action === 'escape' && !plan.cutting) {
      if (!plan.past.length) finish();
      else focusCell(plan.current, true);
      return;
    }
    const previous = plan.rows;
    cellCommand(plan, action, range);
    if (plan.rows !== previous) display.arrange(plan.rows);
    update();
    focusCell(plan.current, action === 'addMarkdown' || action === 'insertBefore');
  }
  bindRows(select, run);
  button.onclick = () => {
    if (plan && !plan.past.length) return finish();
    select();
    if (plan && !plan.rows.length) run('addMarkdown');
  };
  bindPlanTools(run, finish);
  return {
    get active() {
      return !!plan;
    },
    get changed() {
      return !!plan?.past.length;
    },
    get cutting() {
      return !!plan?.cutting;
    },
    finish,
    save: () => saveArrangement(file, plan, finish)
  };
}

function bindPlanTools(run, finish) {
  for (const action of ['undo', 'redo']) $('#' + action + 'Cells').onclick = () => run(action);
  $('#cancelCells').onclick = () => finish();
}

function stepSelection(plan, action, range) {
  const index = plan.rows.indexOf(plan.current) + (action === 'up' ? -1 : 1);
  if (plan.rows[index]) plan.select(index, range);
}

function cellCommand(plan, action, range) {
  if (['up', 'down'].includes(action)) return stepSelection(plan, action, range);
  if (action === 'escape') return plan.clear();
  if (['undo', 'redo'].includes(action)) {
    if (!$('#' + action + 'Cells').disabled) plan.undo(action === 'redo');
    return;
  }
  if (plan.current) {
    const button = plan.current.node.querySelector('[data-action=' + action + ']');
    if (button.disabled || button.hidden) return;
  }
  if (['copy', 'cut'].includes(action)) plan.remember(action === 'cut');
  else if (action.startsWith('paste')) plan.paste(action === 'pasteBefore');
  else plan.insert(action === 'insertBefore');
}

async function saveArrangement(file, plan, finish) {
  const workspace = $('#workspace'),
    bar = $('#organizer');
  workspace.inert = bar.inert = true;
  let result;
  try {
    result = await file.saveOrder(plan.rows.map(planRow));
  } catch (err) {
    alertUser(err.message + ' Copy any new text before discarding the arrangement.');
    return;
  } finally {
    workspace.inert = bar.inert = false;
  }
  finish(result);
}
