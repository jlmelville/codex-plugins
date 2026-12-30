(() => {
  // All routes into the source (search, review, preview and the outline)
  // expose the containing cell and any collapsed lines before scrolling.
  function reveal(cell, from = 0, to = from, focus = true) {
    notebook.expose(cell);
    activeCell = cell;
    const view = cell.view,
      selection = cm.state.EditorSelection.single(from, to);
    const effects = [EditorView.scrollIntoView(selection.main, { y: 'center' })];
    for (const pos of new Set([from, to])) {
      const block = view.lineBlockAt(pos);
      if (block.widget) effects.push(cm.merge.uncollapseUnchanged.of(block.from));
    }
    view.dispatch({ selection, effects, userEvent: 'select' });
    if (focus) view.focus();
    preview.follow(cell);
  }

  const preview = mountPreview(reveal, call);
  const search = finder.mount(
    () => Array.from(cells.values()),
    () => activeCell,
    reveal
  );
  const notebook = mountNotebook(reveal, call);
  const outline = mountOutline(reveal);
  async function call(name, args) {
    const result = await request('tools/call', { name, arguments: args });
    if (result?.isError) throw Error(result.content?.[0]?.text || 'Notebook operation failed.');
    if (!result?._meta?.revision) throw Error('No confirmation from the notebook editor.');
    return result._meta;
  }
  const documentFile = new NotebookFile(call, notebook, preview, refreshContext);

  function refreshContext(data) {
    const rows = document.querySelectorAll('#cells details');
    let index = 0;
    for (const row of data.cells) {
      if (row.kind === 'markdown') continue;
      const previous = rows[index++];
      const next = addContext(row, data.language);
      next.hidden = previous.hidden;
      next.open = previous.open;
      previous.replaceWith(next);
    }
  }

  function addMarkdown(data) {
    const number = data.index + 1,
      row = document.createElement('article');
    const cell = { row, index: data.index, id: data.id, saved: data.text.replace(/\r\n?/g, '\n') };
    cell.opened = cell.saved;
    const tag = document.createElement('span'),
      host = document.createElement('div');
    tag.className = 'number';
    tag.textContent = number;
    tag.title = 'Notebook cell ' + number;
    host.className = 'cell';
    row.dataset.cell = number;
    row.append(tag, host);
    const readOnly = !writable || !data.editable;
    if (!data.editable) {
      const label = document.createElement('span');
      label.className = 'locked';
      label.textContent = 'Read only · locked by notebook';
      row.append(label);
    }
    cell.view = new EditorView({
      parent: host,
      dispatchTransactions: dispatchCellEdits,
      doc: cell.saved,
      extensions: [
        cm.state.EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({
          'aria-label': 'Markdown cell ' + number,
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
          autocomplete: 'off'
        }),
        EditorView.lineWrapping,
        rmdSyntax.source,
        placeholder('Write Markdown…'),
        review.extensions,
        rewriteSlot.of([]),
        finder.extension,
        replacementHistory,
        EditorView.domEventHandlers({
          focus() {
            activeCell = cell;
          }
        }),
        notebook.cellHistory(cell),
        keymap.of([...historyKeymap, ...standardKeymap]),
        EditorView.updateListener.of((change) => {
          if (change.docChanged) preview.changed(cell);
          if (change.selectionSet) preview.follow(cell);
          if (cell.view) {
            documentFile.onEdit(cell, change);
            notebook.onEdit(cell, change);
            search.onEdit(change);
            outline.onEdit(cell, change);
          }
        })
      ]
    });
    cells.set(data.index, cell);
    return row;
  }
  function addContext(data, language) {
    const row = document.createElement('details'),
      label = document.createElement('summary');
    const code = document.createElement('pre');
    const lines = data.text.split('\n').length;
    label.textContent =
      'Cell ' +
      (data.index + 1) +
      (data.kind === 'code' ? ' · Code' : ' · Raw') +
      ' · ' +
      lines +
      (lines === 1 ? ' line' : ' lines') +
      ' · Read only';
    rmdSyntax.code(code, data.text, data.kind === 'code' ? language : '');
    row.append(label, code);
    row.hidden = true;
    return row;
  }
  $('#context').onchange = (event) => {
    const main = $('main');
    const first = main.scrollTop > 0 ? firstVisibleCell() : null;
    const top = first?.row.getBoundingClientRect().top;
    for (const row of document.querySelectorAll('#cells details'))
      row.hidden = !event.target.checked;
    if (first) main.scrollTop += first.row.getBoundingClientRect().top - top;
  };

  $('#reference').onclick = () => {
    const cell =
      activeCell && !activeCell.row.hidden
        ? activeCell
        : (firstVisibleCell() ?? cells.values().next().value);
    if (cell)
      showPassage(
        cell.view.state,
        cellLocations(cell),
        $('#name').textContent,
        dirty.has(cell.index),
        cell
      );
  };

  async function load(file) {
    $('#name').textContent = $('#name').title = file.name;
    document.title = file.name + ' · Notebook Editor';
    try {
      const data = await call('read_notebook_cells', {});
      revision = data.revision;
      writable = data.writable && data.cells.some((c) => c.editable);
      const rows = document.createDocumentFragment();
      for (const c of data.cells)
        rows.append(c.kind === 'markdown' ? addMarkdown(c) : addContext(c, data.language));
      $('#cells').append(rows);
      $('#empty').hidden = cells.size > 0;
      $('#outline').disabled = cells.size === 0;
      $('#summary').textContent =
        cells.size + (cells.size === 1 ? ' Markdown cell' : ' Markdown cells');
      $('#context').closest('label').hidden = cells.size === data.cells.length;
      $('#find').disabled = $('#review').disabled = !cells.size;
      $('nav').hidden = false;
      $('#preview').disabled = false;
      documentFile.opened(data);
    } catch (error) {
      $('#status').textContent = 'Could not open';
      alertUser(error.message);
    }
  }

  const request = connectHost(
    'notebook-editor',
    (selected) => {
      if (!selected?.resourceUri || !/\.ipynb$/i.test(selected.name)) {
        alertUser('Open a local .ipynb file in Codex.');
        return false;
      }
      load(selected);
      return true;
    },
    alertUser
  );
})();
