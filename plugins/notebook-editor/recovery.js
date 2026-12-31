// The helper accepts indices only against an exact file revision. The editor
// also has live per-cell histories, search results and output positions.
// Reuse them only when each ID still identifies the same slot and kind.
function notebookLayout(rows) {
  const layout = new Map();
  for (const { id, index, kind, editable } of rows) {
    if (typeof id !== 'string' || !id || layout.has(id)) return null;
    layout.set(id, { index, kind, editable });
  }
  return layout;
}

function checkLayout(opened, data) {
  if (!data.writable) throw Error('The notebook is now read only.');
  const latest = notebookLayout(data.cells);
  if (!opened || !latest)
    throw Error('Missing or duplicate cell IDs. Copy your edits before reopening.');
  if (opened.size !== latest.size)
    throw Error('Cell count changed. Copy your edits before reopening.');
  for (const [id, cell] of latest) {
    const old = opened.get(id);
    if (
      !old ||
      old.index !== cell.index ||
      old.kind !== cell.kind ||
      old.editable !== cell.editable
    )
      throw Error(
        'Cell identity, order, type or edit permissions changed. Copy your edits before reopening.'
      );
  }
}

function copyEdits() {
  const dialog = $('#draftCopy');
  const choice = $('#copyCell');
  const field = $('#copyText');
  choice.replaceChildren();
  for (const cell of cells.values()) {
    if (dirty.has(cell.index))
      choice.add(new Option('Markdown cell ' + (cell.index + 1), cell.index));
  }
  function select() {
    field.value = cells.get(Number(choice.value)).view.state.doc.toString();
    field.focus();
    field.select();
  }
  choice.onchange = select;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclose = () => (field.value = '');
  dialog.showModal();
  select();
}

function markCell(cell) {
  const changed = cell.view.state.doc.toString() !== cell.saved;
  if (changed) dirty.add(cell.index);
  else dirty.delete(cell.index);
  cell.row.classList.toggle('changed', changed);
}

function alertUser(message) {
  $('#alert').textContent = message;
  $('#alert').hidden = !message;
}

class NotebookFile {
  blocked = false;
  reviewing = false;

  constructor(call, notebook, preview, refreshContext) {
    this.call = call;
    this.notebook = notebook;
    this.preview = preview;
    this.refreshContext = refreshContext;
    $('#reload').onclick = () => this.reload();
    $('#copyDraft').onclick = copyEdits;
    $('#save').onclick = () => this.save();
    document.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!document.querySelector('dialog[open]')) this.save();
      }
    });
  }

  opened(data) {
    this.data = data;
    this.layout = notebookLayout(data.cells);
    this.update();
    $('#status').textContent = writable ? 'Ready' : 'Read only';
  }

  resolved() {
    return Array.from(cells.values()).every((cell) => review.matches(cell.view.state, 'disk'));
  }

  pending() {
    return this.reviewing || !!dirty.size || this.organizer.changed;
  }

  update() {
    const busy = !!transferring;
    const pending = this.pending();
    document.body.classList.toggle('pending', pending);
    const locked = busy || this.blocked || !writable;
    $('#save').disabled = locked || !pending || this.organizer.cutting;
    $('#save span').textContent = this.organizer.changed ? 'Save cells' : 'Save';
    $('#checkpoint').disabled = locked || pending;
    $('#reload').disabled = busy || !writable || !cells.size || this.organizer.active;
    $('#copyDraft').hidden = !dirty.size;
    $('#preview').disabled = busy && $('#pane').hidden;
    $('#organize').disabled = locked || this.reviewing;
    $('#status').textContent = this.status();
  }

  status() {
    if (transferring) return transferring;
    if (!writable) return 'Read only';
    if (this.blocked) return 'Check disk';
    if (this.organizer.changed) return dirty.size ? 'Order + prose unsaved' : 'Order unsaved';
    if (this.reviewing) {
      const ready = this.resolved();
      const warning = ready ? '' : 'Choose which text to keep before saving.';
      if ($('#alert').textContent !== warning) alertUser(warning);
      return ready ? 'Review complete · Save to finish' : 'Review disk changes';
    }
    return dirty.size ? dirty.size + ' unsaved' : 'Saved';
  }

  onEdit(cell, change) {
    if (change.docChanged) markCell(cell);
    if (transferring || !change.transactions.length) return;
    if (
      change.docChanged ||
      (this.reviewing &&
        review.matches(change.startState, 'disk') !== review.matches(change.state, 'disk'))
    )
      this.update();
  }

  block(message) {
    this.blocked = true;
    alertUser(message + ' Your draft is still in this tab.');
  }

  async reload() {
    if ($('#reload').disabled || $('#review').disabled) return;
    const before = Array.from(cells.values(), (cell) => [cell, cell.view.state.doc]);
    transferring = 'Checking disk…';
    $('#review').disabled = true;
    this.update();
    try {
      const data = await this.call('read_notebook_cells', {});
      if (data.revision === revision) {
        this.blocked = false;
        if (this.reviewing) this.notebook.showDisk();
        alertUser('No new version found.');
        return;
      }
      checkLayout(this.layout, data);
      await this.notebook.prepare(data.revision);
      if (
        document.querySelector('dialog[open]') ||
        before.some(([cell, doc]) => cell.view.state.doc !== doc)
      ) {
        return this.block('Draft kept. Reload again to compare with disk.');
      }
      this.adopt(data);
    } catch (error) {
      this.block(error.message);
    } finally {
      $('#review').disabled = false;
      transferring = '';
      this.update();
    }
  }

  adopt(data) {
    const keepDraft = this.reviewing || dirty.size > 0;
    for (const row of data.cells) {
      if (row.kind !== 'markdown') continue;
      const cell = cells.get(row.index);
      cell.saved = row.text.replace(/\r\n?/g, '\n');
      if ((!keepDraft || !row.editable) && cell.saved !== cell.view.state.doc.toString()) {
        cell.view.dispatch({
          changes: { from: 0, to: cell.view.state.doc.length, insert: cell.saved },
          annotations: row.editable
            ? cm.commands.isolateHistory.of('full')
            : cm.state.Transaction.addToHistory.of(false),
          userEvent: 'input.reload'
        });
      }
      markCell(cell);
    }
    this.refreshContext(data);
    this.data = data;
    revision = data.revision;
    this.blocked = false;
    this.reviewing = !!dirty.size;
    if (this.reviewing) this.notebook.showDisk(true);
    else this.notebook.leaveDisk(true);
    this.preview.reloaded();
    alertUser('');
  }

  edits() {
    return [...dirty].map((index) => ({
      index,
      text: cells.get(index).view.state.doc.toString()
    }));
  }

  async saveOrder(order) {
    transferring = 'Saving cells…';
    this.update();
    try {
      const edits = this.edits().filter(({ index }) => order[index].op !== 'insert');
      return await this.call('arrange_notebook_cells', { revision, edits, order });
    } finally {
      transferring = '';
      this.update();
    }
  }

  async save() {
    if ($('#save').disabled) return;
    if (this.organizer.changed) return this.organizer.save();
    if (this.organizer.active) this.organizer.finish();
    if (this.reviewing && !this.resolved()) {
      this.notebook.showDisk();
      alertUser('Choose which text to keep before saving.');
      return;
    }
    const edits = this.edits();
    transferring = 'Saving…';
    this.update();
    try {
      if (edits.length) {
        const result = await this.call('save_notebook_markdown', { revision, edits });
        revision = result.revision;
        for (const edit of edits) {
          const cell = cells.get(edit.index);
          cell.saved = edit.text;
          markCell(cell);
        }
      } else {
        // All choices matched disk. Confirm that exact revision without writing.
        const latest = await this.call('read_notebook_cells', {});
        if (latest.revision !== revision)
          throw Error('The file changed on disk. Reload & review again.');
      }
      if (this.reviewing) this.notebook.leaveDisk();
      this.reviewing = false;
      alertUser('');
    } catch (error) {
      this.block(error.message);
    } finally {
      transferring = '';
      this.update();
    }
  }
}
