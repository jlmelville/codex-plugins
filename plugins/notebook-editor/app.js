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
  const added = new Set();
  documentFile.organizer = mountOrganizer(documentFile, { begin, arrange, finish });

  function refreshContext(data) {
    const rows = document.querySelectorAll('#cells .context');
    let index = 0;
    for (const row of data.cells) {
      if (row.kind === 'markdown') continue;
      const previous = rows[index++];
      const next = addContext(row, data.language);
      next.hidden = previous.hidden;
      next.querySelector('details').open = previous.querySelector('details').open;
      previous.replaceWith(next);
    }
  }

  function numberRow(row, index) {
    const number = row.querySelector('.number');
    row.dataset.cell = index + 1;
    number.textContent = index + 1;
    number.title = 'Select cell ' + (index + 1) + ' for cell commands';
    number.setAttribute('aria-label', 'Select cell ' + (index + 1));
  }

  function entry(kind, data) {
    const row = document.createElement(kind);
    row.className = 'entry';
    const tag = document.createElement('button');
    tag.type = 'button';
    tag.className = 'number';
    tag.setAttribute('aria-pressed', 'false');
    row.append(tag, $('#separator').content.cloneNode(true));
    numberRow(row, data.index);
    row.querySelector('[data-action=cut]').disabled = !data.movable;
    return row;
  }

  function addMarkdown(data) {
    const row = entry('article', data);
    const cell = { row, index: data.index, id: data.id, saved: data.text.replace(/\r\n?/g, '\n') };
    cell.opened = cell.saved;
    const host = document.createElement('div');
    host.className = 'cell';
    row.append(host);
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
        EditorView.contentAttributes.of(() => ({
          'aria-label': 'Markdown cell ' + (cell.index + 1),
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
          autocomplete: 'off'
        })),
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
            placeChanged();
          }
        }),
        notebook.cellHistory(cell),
        keymap.of([...historyKeymap, ...standardKeymap]),
        EditorView.updateListener.of((change) => {
          if (change.docChanged) preview.changed(cell);
          if (change.selectionSet) preview.follow(cell);
          if (cell.view) {
            documentFile.onEdit(cell, change);
            if (change.selectionSet || change.docChanged) placeChanged();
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
    const row = entry('div', data),
      details = document.createElement('details'),
      label = document.createElement('summary');
    const code = document.createElement('pre');
    const lines = data.text.split('\n').length;
    label.textContent =
      (data.kind === 'code' ? 'Code' : 'Raw') +
      ' · ' +
      lines +
      (lines === 1 ? ' line' : ' lines') +
      ' · Read only';
    rmdSyntax.code(code, data.text, data.kind === 'code' ? language : '');
    if (data.outputs)
      label.textContent += ' · ' + data.outputs + (data.outputs === 1 ? ' output' : ' outputs');
    details.append(label, code);
    row.classList.add('context');
    row.append(details);
    row.hidden = !$('#context').checked;
    return row;
  }
  $('#context').onchange = (event) => {
    const main = $('main');
    const first = main.scrollTop > 0 ? firstVisibleCell() : null;
    const top = first?.row.getBoundingClientRect().top;
    for (const row of document.querySelectorAll('#cells .context'))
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

  function updateSummary() {
    $('#empty').hidden = cells.size > 0;
    $('#summary').textContent =
      cells.size + (cells.size === 1 ? ' Markdown cell' : ' Markdown cells');
  }
  function updateNavigation(arranging = false) {
    const disabled = arranging || !cells.size;
    $('#find').disabled = $('#reference').disabled = $('#review').disabled = disabled;
    // Even a notebook without prose can have a saved place to forget.
    $('#outline').disabled = arranging || (!cells.size && !places);
  }
  function updateTools() {
    updateSummary();
    $('#context').closest('label').hidden = cells.size === documentFile.data.cells.length;
    updateNavigation();
    $('nav').hidden = false;
    $('#preview').disabled = false;
    documentFile.update();
    if (writable && !documentFile.pending()) $('#status').textContent = 'Ready';
  }

  let showingCode;
  function begin(node) {
    showingCode = $('#context').checked;
    $('#context').checked = true;
    const top = node?.getBoundingClientRect().top;
    for (const id of ['find', 'outline', 'review']) {
      const button = $('#' + id);
      if (button.matches('[aria-expanded=true],[aria-pressed=true]')) button.click();
    }
    for (const row of document.querySelectorAll('#cells .context')) row.hidden = false;
    updateNavigation(true);
    $('#context').disabled = $('#back').disabled = true;
    if (node) $('main').scrollTop += node.getBoundingClientRect().top - top;
  }

  function mountRow(row, index) {
    const data = { ...row, index };
    if (row.kind !== 'markdown') {
      row.node = addContext(data, documentFile.data.language);
      row.node.hidden = false;
      return;
    }
    row.node = addMarkdown(data);
    row.cell = cells.get(index);
    if (row.base !== undefined) row.cell.saved = row.base;
    added.add(row.cell);
  }

  // The source and preview use the proposed positions. Each row keeps a
  // separate disk index for copying outputs without reading them into JS again.
  function arrange(rows) {
    const list = document.createDocumentFragment();
    cells.clear();
    dirty.clear();
    for (const [index, row] of rows.entries()) {
      if (!row.node) mountRow(row, index);
      numberRow(row.node, index);
      if (row.cell) {
        row.cell.index = index;
        cells.set(index, row.cell);
        markCell(row.cell);
        row.cell.view.dispatch({});
      }
      list.append(row.node);
    }
    $('#cells').replaceChildren(list);
    updateSummary();
    if (activeCell && cells.get(activeCell.index) !== activeCell) activeCell = null;
    preview.arrange(rows);
  }

  function commitRows(rows, result) {
    const data = { ...documentFile.data, revision: result.revision, cells: [] };
    revision = result.revision;
    for (const [index, row] of rows.entries()) {
      const { kind, editable, movable, outputs, cell } = row;
      const text = cell ? cell.view.state.doc.toString() : row.text;
      const id = result.ids[index];
      data.cells.push({ kind, editable, movable, outputs, text, index, id });
      if (cell) {
        cell.id = id;
        cell.saved = text;
        markCell(cell);
      }
    }
    notebook.arranged([...cells.values()].filter((cell) => added.has(cell)));
    alertUser('');
    documentFile.opened(data);
    updateTools();
    preview.reloaded();
  }

  function finish(rows, result, changed) {
    if (result) commitRows(rows, result);
    else if (changed) arrange(rows);
    const kept = new Set(cells.values());
    for (const cell of added) if (!kept.has(cell)) cell.view.destroy();
    notebook.retain(kept);
    added.clear();
    for (const { node, movable } of rows) {
      node.classList.remove('chosen', 'cut', 'current');
      node.querySelector('.number').setAttribute('aria-pressed', 'false');
      node.querySelector('[data-action=cut]').disabled = !movable;
      for (const action of node.querySelectorAll('[data-action^=paste]')) action.hidden = true;
      node.hidden = node.classList.contains('context') && !showingCode;
    }
    $('#context').checked = showingCode;
    $('#context').disabled = false;
    $('#back').disabled = !outline.hasTrail();
    updateNavigation();
    documentFile.update();
    placeChanged();
  }

  async function load(file) {
    $('#name').textContent = $('#name').title = file.name;
    document.title = file.name + ' · Notebook Editor';
    try {
      const data = await call('read_notebook_cells', {});
      revision = data.revision;
      writable = data.writable;
      const rows = document.createDocumentFragment();
      for (const c of data.cells)
        rows.append(c.kind === 'markdown' ? addMarkdown(c) : addContext(c, data.language));
      $('#cells').append(rows);
      documentFile.opened(data);
      await rememberPlace(
        (args) => request('tools/call', { name: 'notebook_place', arguments: args }),
        notebookPlace(documentFile)
      );
      updateTools();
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
