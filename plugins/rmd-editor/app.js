(() => {
  const { EditorState } = cm.state;
  const { EditorView, keymap } = cm.view;
  const { history: editHistory, historyKeymap, standardKeymap, undo, undoDepth } = cm.commands;
  let editor, opened;
  const source = () => editor.state.doc.toString();
  const button = document.querySelector('#save');
  if (!navigator.platform.startsWith('Mac')) button.querySelector('kbd').textContent = 'Ctrl+S';
  const statusLine = document.querySelector('#status');

  function setStatus(text, warn = false) {
    statusLine.textContent = text;
    statusLine.classList.toggle('warn', warn);
  }

  let file;
  let saved,
    etag,
    newline,
    saving = false;
  const request = connectHost(
    'rmd-editor',
    (selected) => {
      if (!/\.rmd$/i.test(selected?.name) || !selected.resourceUri) {
        setStatus('Select an .Rmd file.', true);
        return false;
      }
      file = selected;
      loadFile();
      return true;
    },
    (message) => setStatus(message, true)
  );
  function editing(label) {
    return [
      EditorView.contentAttributes.of({
        'aria-label': label,
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
        autocomplete: 'off'
      }),
      EditorView.lineWrapping,
      editHistory(),
      keymap.of([...historyKeymap, ...standardKeymap])
    ];
  }

  async function loadFile() {
    document.querySelector('#filename').textContent = file.name;
    document.title = file.name + ' · R Markdown Editor';
    setStatus('Reading…');
    try {
      const result = await request('resources/read', {
        uri: file.resourceUri,
        _meta: { 'openai/resource': { representation: 'text' } }
      });
      const entry = result.contents.find((item) => item.uri === file.resourceUri);
      if (typeof entry?.text !== 'string') throw new Error();
      const meta = entry._meta?.['openai/resource'];
      newline = entry.text.includes('\r\n') ? '\r\n' : '\n';
      const writable = meta?.writable === true && !!meta.etag;
      opened = saved = entry.text.replaceAll('\r\n', '\n');
      etag = meta?.etag;
      editor = new EditorView({
        parent: document.querySelector('#source'),
        doc: opened,
        extensions: [
          EditorState.readOnly.of(!writable),
          EditorView.editable.of(writable),
          editing('R Markdown source'),
          rmdSyntax.source,
          review.extensions,
          finder.extension,
          EditorView.updateListener.of(onEdit)
        ]
      });
      editor.scrollDOM.addEventListener('scroll', () => scheduleFollow());
      findButton.disabled = preview.disabled = reviewButton.disabled = false;
      if (!writable) return setStatus('Read only · Codex did not grant a versioned write.', true);
      setStatus('Ready');
      editor.focus();
    } catch {
      setStatus('Could not read this file from Codex.', true);
    }
  }

  function update() {
    const dirty = saved !== source();
    const combined = 'Save & Preview';
    button.disabled = saving || editor.state.readOnly || !dirty;
    button.querySelector('span').textContent = dirty && !pane.hidden ? combined : 'Save';
    preview.disabled = saving && pane.hidden;
    preview.querySelector('span').textContent = !pane.hidden
      ? 'Hide preview'
      : dirty
        ? combined
        : 'Preview';
    refresh.disabled = busy || saving || dirty;
    if (!pane.hidden) showProgress();
  }
  const findButton = document.querySelector('#find');
  findButton.onclick = () => finder.toggle(editor);
  const reviewButton = document.querySelector('#review');
  const reviewBar = document.querySelector('#reviewBar');
  const compact = document.querySelector('#compact');
  const previous = document.querySelector('#previous');
  const next = document.querySelector('#next');
  const undoButton = document.querySelector('#undo');
  const rewrite = document.querySelector('#rewrite');
  const replacement = document.querySelector('#rewriteText');

  function onEdit(change) {
    if (!editor) return;
    if (change.docChanged) {
      update();
      if (!saving) setStatus(button.disabled ? 'Unchanged' : 'Unsaved');
      previewJump = null;
    }
    updateReview(change);
    updateNavigation(change);
  }
  function updateReview(change) {
    if (!reviewBar.hidden && change.transactions.length) {
      const count = review.chunks(change.state).length;
      document.querySelector('#remaining').textContent = count ? count + ' left' : 'All reviewed';
      previous.disabled = next.disabled = count === 0;
      undoButton.disabled = change.state.readOnly || !undoDepth(change.state);
    }
    if (!reviewBar.hidden && (change.transactions.length || change.viewportChanged)) labelChanges();
  }
  function updateNavigation(change) {
    if (change.docChanged || change.geometryChanged || change.heightChanged) landmarks = null;
    if (change.selectionSet || change.docChanged || change.geometryChanged) {
      scheduleFollow(change.selectionSet || change.docChanged);
    }
  }

  function decide(chunk, action, text) {
    const transaction = review.resolve(editor.state, chunk, action, text);
    if (transaction) editor.dispatch(transaction);
    editor.focus();
  }

  function editPassage(chunk) {
    const { a, b, before, after } = review.passage(editor.state, chunk);
    const deletion = !after;
    const title = deletion
      ? 'Rewrite deleted text'
      : before
        ? 'Rewrite change'
        : 'Rewrite addition';
    document.querySelector('#rewriteTitle').textContent = title;
    const { text, offset, wrap } = review.rewriteText(before, after);
    const doc = deletion ? editor.state.field(review.baseline) : editor.state.doc;
    const from = (deletion ? a : b) + offset;
    const box = new EditorView({
      parent: replacement,
      doc: text,
      extensions: [editing(title), rmdSyntax.fragment(doc, from, from + text.length)]
    });
    const apply = document.querySelector('#applyRewrite');
    apply.onclick = () => {
      const value = box.state.doc.toString();
      if (!value.trim()) return box.focus();
      rewrite.close();
      decide(chunk, 'rewrite', wrap(value));
    };
    rewrite.addEventListener(
      'close',
      () => {
        apply.onclick = null;
        box.destroy();
      },
      { once: true }
    );
    rewrite.showModal();
    box.focus();
  }
  document.querySelector('#cancelRewrite').onclick = () => rewrite.close();

  // CodeMirror creates the two control slots for each chunk. Resolve the
  // position on click because edits above a widget can move it.
  function controls(type) {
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
        if (action === 'rewrite') editPassage(chunk);
        else decide(chunk, action);
      };
      group.append(control);
    }
    return group;
  }

  // Buttons are built by CodeMirror before they have a document position.
  // Label the mounted ones after layout, including newly scrolled-in passages.
  function labelChanges() {
    const byStart = new Map(review.chunks(editor.state).map((chunk) => [chunk.fromB, chunk]));
    for (const row of editor.dom.querySelectorAll('.cm-chunkButtons')) {
      const chunk = byStart.get(editor.posAtDOM(row));
      if (!chunk) continue;
      const { before, after, b } = review.passage(editor.state, chunk);
      const kind = !after ? 'Deletion' : !before ? 'Addition' : 'Change';
      const label = kind + ' · L' + editor.state.doc.lineAt(b).number;
      const marker = row.querySelector('small');
      if (marker.textContent === label) continue;
      marker.textContent = label;
      row.querySelector('[data-action=keep]').textContent = after ? 'Keep' : 'Keep deletion';
      row.querySelector('[data-action=restore]').textContent = before
        ? 'Restore original'
        : 'Remove addition';
    }
  }

  function jump(direction) {
    const chunks = review.chunks(editor.state);
    if (!chunks.length) return;
    const pos = editor.state.selection.main.head;
    const target =
      direction < 0
        ? (chunks.findLast((c) => c.fromB < pos) ?? chunks.at(-1))
        : direction > 0
          ? (chunks.find((c) => c.fromB > pos) ?? chunks[0])
          : chunks[0];
    editor.dispatch({
      selection: { anchor: target.fromB },
      effects: EditorView.scrollIntoView(target.fromB, { y: 'center' })
    });
    editor.focus();
    scheduleFollow(true);
  }

  function showReview(enabled) {
    reviewBar.hidden = !enabled;
    reviewButton.setAttribute('aria-pressed', String(enabled));
    editor.dispatch(review.toggle(editor.state, enabled, compact.checked, controls));
    landmarks = null;
  }

  reviewButton.onclick = async () => {
    if (!reviewBar.hidden) return showReview(false);
    if (!editor.state.field(review.baseline)) {
      reviewButton.disabled = true;
      let meta;
      try {
        const result = await request('tools/call', { name: 'review_rmd', arguments: {} });
        if (!result.isError) meta = result._meta;
      } catch {
        /* Older servers may have only the preview tool. */
      }
      const git = typeof meta?.original === 'string' && typeof meta.revision === 'string';
      document.querySelector('#compare').textContent = git
        ? 'Git · ' + meta.revision.slice(0, 8)
        : 'No Git version · Compared with text at open';
      editor.dispatch(review.start(git ? meta.original : opened));
      reviewButton.disabled = false;
    }
    showReview(true);
    jump(0);
  };
  compact.onchange = () => {
    showReview(true);
    if (compact.checked) jump(0);
  };
  previous.onclick = () => jump(-1);
  next.onclick = () => jump(1);
  undoButton.onclick = () => {
    undo(editor);
    editor.focus();
  };
  document.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      editor &&
      !rewrite.open &&
      cm.search.searchPanelOpen(editor.state)
    ) {
      event.preventDefault();
      finder.toggle(editor);
      return;
    }
    if (event.key !== 'F7' || reviewBar.hidden || rewrite.open) return;
    event.preventDefault();
    jump(event.shiftKey ? -1 : 1);
  });

  async function save(openPreview = false) {
    if (button.disabled) return;
    const draft = source();
    saving = true;
    update();
    setStatus('Saving…');
    try {
      const result = await request('openai/resources/write', {
        uri: file.resourceUri,
        ifMatch: etag,
        text: draft.replaceAll('\n', newline)
      });
      if (result.outcome === 'conflict') {
        setStatus('File changed on disk. Copy your draft before reopening.', true);
      } else if (result.outcome === 'saved' && result.etag) {
        saved = draft;
        etag = result.etag;
        if (openPreview) setPreview(true);
        if (!pane.hidden) render();
        setStatus(saved === source() ? 'Saved' : 'Unsaved');
      } else {
        setStatus('Save not confirmed. Keep this tab open.', true);
      }
    } catch {
      setStatus('Save failed. Your draft is still here.', true);
    } finally {
      saving = false;
      update();
    }
  }
  const preview = document.querySelector('#preview');
  const pane = document.querySelector('#pane');
  const frame = pane.querySelector('iframe');
  const progress = document.querySelector('#progress');
  const refresh = document.querySelector('#refresh');
  const errorBox = document.querySelector('#error');
  const theme = document.querySelector('#theme');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let renderer = '';
  let busy = false,
    queued = false;

  function applyTheme(doc) {
    if (theme.hidden || !doc) return;
    const auto = dark.matches ? 'dark' : 'light';
    doc.documentElement.dataset.bsTheme = theme.value === 'auto' ? auto : theme.value;
  }
  theme.addEventListener('change', () => applyTheme(frame.contentDocument));
  dark.addEventListener('change', () => applyTheme(frame.contentDocument));

  function showProgress() {
    progress.textContent = busy
      ? 'Rendering…'
      : !errorBox.hidden
        ? frame.hidden
          ? 'Preview failed'
          : 'Showing last good preview'
        : source() === saved
          ? renderer + ' · Up to date'
          : 'Save to update preview';
  }

  // Build section jumps without running the site's JavaScript.
  function addContents(page) {
    const toc = page.querySelector('#toc');
    if (!toc) return;
    // pkgdown's mobile sidebar uses 100vw, which includes the frame's scrollbar.
    toc.closest('aside')?.style.setProperty('max-width', 'calc(100% - 1rem)');
    const list = page.createElement('div');
    list.className = 'nav flex-column';
    for (const section of page.querySelectorAll('main h2[id]')) {
      const link = page.createElement('button');
      link.className = 'nav-link text-start text-body px-2 py-1';
      link.textContent = section.textContent.trim();
      link.onclick = () => section.scrollIntoView();
      list.append(link);
    }
    if (list.childElementCount) toc.append(list);
    else toc.remove();
  }

  let landmarks,
    pendingScroll,
    useCaret = false;
  let previewJump;

  function selectionInBlock(page, event) {
    const node = event.target.closest('p,h1,h2,h3,h4,summary');
    const selection = page.getSelection();
    if (!node || selection?.isCollapsed || !selection?.rangeCount) return;
    const selected = selection.getRangeAt(0);
    if (!node.contains(selected.startContainer) || !node.contains(selected.endContainer)) return;

    return { node, selection, selected };
  }
  function editWord(page, event) {
    if (editor.state.readOnly || event.button !== 0 || event.target.closest('math')) return;
    const hit = selectionInBlock(page, event);
    if (!hit) return;
    const { node, selection, selected } = hit;
    landmarks ??= landmarksFor(page, editor);
    const passage = landmarks.sources.get(node);
    if (!passage) return;
    const offset = wordOffset(page, node, selected, passage);
    if (offset === undefined) return;
    selection.removeAllRanges();
    if (changesOnly()) {
      compact.checked = false;
      showReview(true);
    }
    previewJump = offset;
    editor.dispatch({
      selection: { anchor: offset },
      effects: EditorView.scrollIntoView(offset, { y: 'center' })
    });
    editor.focus();
    // Swallow the selection and layout scroll caused by our own jump.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        previewJump = null;
      })
    );
  }

  function changesOnly() {
    return !reviewBar.hidden && compact.checked;
  }
  function isPreviewVisible() {
    return !pane.hidden && !frame.hidden;
  }
  function followSource() {
    pendingScroll = 0;
    const page = frame.contentDocument;
    if (!isPreviewVisible() || !page?.scrollingElement) return;
    if (previewJump === editor.state.selection.main.head) return;
    landmarks ??= landmarksFor(page, editor);
    scrollPreview(editor, page.scrollingElement, landmarks.points, useCaret, changesOnly());
  }

  function scheduleFollow(caret = false) {
    if (!isPreviewVisible()) return;
    useCaret = caret;
    pendingScroll ||= requestAnimationFrame(followSource);
  }
  function display(html, follow) {
    // Keep document styles, plots and native code folds. The preview sandbox
    // disallows scripts, forms and top navigation. No remote origins are allowed.
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc
      .querySelectorAll('script, iframe, object, embed, base, meta[http-equiv], .code-copy-button')
      .forEach((node) => node.remove());
    const article = doc.documentElement.dataset.rmdPreview === 'pkgdown';
    renderer = article ? 'pkgdown' : 'Quarto';
    theme.hidden = !article || !doc.querySelector('#dropdown-lightswitch');
    if (article) {
      applyTheme(doc);
      // Keep the site masthead. Omit site controls that would need scripts or navigation.
      doc.querySelectorAll('.navbar-toggler, #navbar, .anchor').forEach((node) => node.remove());
      // Keep Bootstrap's link colours after removing navigation targets.
      doc.querySelectorAll('a[href]:not([class])').forEach((a) => (a.className = 'preview-link'));
    }
    doc.querySelectorAll('a[href], area[href]').forEach((node) => node.removeAttribute('href'));
    // Desktop accepts inline CSS but rejects Quarto's data-URL stylesheets.
    // Preserve cascade order and escape closing tags before serializing srcdoc.
    for (const link of doc.querySelectorAll('link[rel="stylesheet"][href^="data:text/css,"]')) {
      const style = doc.createElement('style');
      style.media = link.media;
      style.textContent = decodeURIComponent(
        link.getAttribute('href').slice('data:text/css,'.length)
      ).replaceAll('</', '<\\/');
      link.replaceWith(style);
    }
    const top = frame.contentDocument?.scrollingElement?.scrollTop || 0;
    frame.onload = () => {
      const page = frame.contentDocument;
      if (!page) return;
      if (article) {
        applyTheme(page);
        addContents(page);
      }
      landmarks = previewJump = null;
      page.addEventListener(
        'toggle',
        () => {
          landmarks = null;
        },
        true
      );
      page.addEventListener('dblclick', (event) => editWord(page, event));
      page.scrollingElement?.scrollTo({ top, behavior: 'instant' });
      if (follow) scheduleFollow(useCaret);
    };
    frame.srcdoc = '<!doctype html>' + doc.documentElement.outerHTML;
    frame.hidden = false;
  }

  function previewHtml(result) {
    if (result.isError) throw new Error(result.content?.[0]?.text || 'Render failed.');
    if (!result._meta?.html)
      throw new Error('Codex did not return a preview. Reopen the file and try again.');
    return result._meta.html;
  }
  async function render(follow = true) {
    // If more saves arrive during a render, only render the newest file next.
    if (busy) {
      queued = true;
      return;
    }
    busy = true;
    errorBox.hidden = true;
    update();
    try {
      const result = await request('tools/call', { name: 'preview_rmd', arguments: {} });
      if (pane.hidden || queued) return;
      display(previewHtml(result), follow);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally {
      busy = false;
      if (queued && !pane.hidden) {
        queued = false;
        render();
      } else update();
    }
  }

  function setPreview(visible) {
    pane.hidden = !visible;
    preview.setAttribute('aria-pressed', String(visible));
    document.querySelector('#hint').textContent = visible
      ? 'Runs R on save'
      : 'Preview runs R code';
    if (!visible) queued = false;
    update();
  }

  preview.addEventListener('click', () => {
    if (!pane.hidden) return setPreview(false);
    if (saved !== source()) return save(true);
    setPreview(true);
    render();
  });
  refresh.addEventListener('click', () => render(false));
  button.addEventListener('click', () => save());
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!rewrite.open) save();
    }
  });
})();
