(() => {
  // All routes into the source (search, review, preview and the cell menu)
  // expose the containing cell and any collapsed lines before scrolling.
  function reveal(cell, from = 0, to = from, focus = true) {
    notebook.expose(cell);
    activeCell = cell;
    const view = cell.view,
      selection = cm.state.EditorSelection.single(from, to);
    const effects = [EditorView.scrollIntoView(selection.main, { y: 'center' })];
    const block = view.lineBlockAt(from);
    if (block.widget) effects.push(cm.merge.uncollapseUnchanged.of(block.from));
    view.dispatch({ selection, effects, userEvent: 'select' });
    if (focus) view.focus();
    preview.follow(cell);
  }

  const preview = mountPreview(reveal, call);
  const finder = mountFinder(reveal);
  const notebook = mountNotebook(reveal, call);
  async function call(name, args) {
    const result = await request('tools/call', { name, arguments: args });
    if (result?.isError) throw Error(result.content?.[0]?.text || 'Notebook operation failed.');
    if (!result?._meta?.revision) throw Error('No confirmation from the notebook editor.');
    return result._meta;
  }
  function alertUser(message) {
    $('#alert').textContent = message;
    $('#alert').hidden = !message;
  }
  function update() {
    document.body.classList.toggle('pending', dirty.size > 0);
    $('#save').disabled = saving || !writable || !dirty.size;
    $('#preview').disabled = saving && $('#pane').hidden;
    $('#status').textContent = saving
      ? 'Saving…'
      : dirty.size
        ? dirty.size + ' unsaved'
        : !writable
          ? 'Read only'
          : 'Saved';
  }
  function mark(cell) {
    const changed = cell.view.state.doc.toString() !== cell.saved;
    if (changed) dirty.add(cell.index);
    else dirty.delete(cell.index);
    cell.row.classList.toggle('changed', changed);
  }
  function cellCaption(cell, number) {
    const text = cell.view.state.doc
      .toString()
      .trimStart()
      .replace(/^#+\s*/, '');
    return number + '  ·  ' + (text.split('\n')[0].slice(0, 64) || 'Empty cell');
  }
  function addMarkdown(data) {
    const number = data.index + 1,
      row = document.createElement('article');
    const cell = { row, index: data.index, saved: data.text.replace(/\r\n?/g, '\n') };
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
    const option = new Option('', String(number));
    function caption() {
      option.text = cellCaption(cell, number);
    }
    cell.view = new EditorView({
      parent: host,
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
        finder.extension,
        EditorView.domEventHandlers({
          focus() {
            activeCell = cell;
          }
        }),
        editHistory(),
        keymap.of([...historyKeymap, ...standardKeymap]),
        EditorView.updateListener.of((change) => {
          if (change.docChanged) {
            mark(cell);
            caption();
            update();
            preview.changed(cell);
          }
          if (change.selectionSet) preview.follow(cell);
          if (cell.view) {
            notebook.onEdit(cell, change);
            finder.onEdit(cell, change);
          }
        })
      ]
    });
    caption();
    $('#jump').add(option);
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
  $('#jump').onchange = (event) => {
    if (!event.target.value) return;
    const cell = cells.get(Number(event.target.value) - 1);
    event.target.value = '';
    reveal(cell);
  };
  $('#context').onchange = (event) => {
    const main = $('main'),
      edge = main.getBoundingClientRect().top;
    const first =
      main.scrollTop > 0
        ? Array.from(cells.values()).find(
            (c) => !c.row.hidden && c.row.getBoundingClientRect().bottom > edge
          )
        : null;
    const top = first?.row.getBoundingClientRect().top;
    for (const row of document.querySelectorAll('#cells details'))
      row.hidden = !event.target.checked;
    if (first) main.scrollTop += first.row.getBoundingClientRect().top - top;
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
      $('#jump').disabled = cells.size === 0;
      $('#summary').textContent =
        cells.size + (cells.size === 1 ? ' Markdown cell' : ' Markdown cells');
      $('#context').closest('label').hidden = cells.size === data.cells.length;
      $('#find').disabled = $('#review').disabled = !cells.size;
      $('nav').hidden = false;
      $('#preview').disabled = false;
      $('#status').textContent = writable ? 'Ready' : 'Read only';
    } catch (error) {
      $('#status').textContent = 'Could not open';
      alertUser(error.message);
    }
  }

  async function save() {
    if ($('#save').disabled) return;
    const edits = [...dirty].map((index) => ({
      index,
      text: cells.get(index).view.state.doc.toString()
    }));
    saving = true;
    update();
    try {
      const result = await call('save_notebook_markdown', { revision, edits });
      revision = result.revision;
      for (const edit of edits) {
        const cell = cells.get(edit.index);
        cell.saved = edit.text;
        mark(cell);
      }
      alertUser('');
    } catch (error) {
      alertUser(error.message + ' Your draft is still in this tab.');
    } finally {
      saving = false;
      update();
    }
  }
  $('#save').onclick = save;
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!$('#rewrite').open) save();
    }
  });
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
