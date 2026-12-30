(() => {
  const { EditorState } = cm.state;
  const { EditorView, keymap } = cm.view;
  const { history: editHistory, historyKeymap, standardKeymap, undo, undoDepth } = cm.commands;
  let editor, session, outline;
  const button = document.querySelector('#save');
  const request = connectHost(
    'rmd-editor',
    (selected) => {
      if (!/\.rmd$/i.test(selected?.name) || !selected.resourceUri) {
        setStatus('Select an .Rmd file.', true);
        return false;
      }
      loadFile(selected.name, selectedFile(request, selected.resourceUri, { uniformLines: true }));
      return true;
    },
    (message) => setStatus(message, true)
  );
  function editing(label) {
    return [
      EditorView.contentAttributes.of({
        'aria-label': label,
        tabindex: '0',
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

  async function loadFile(name, file) {
    document.querySelector('#filename').textContent = name;
    document.title = name + ' · R Markdown Editor';
    setStatus('Reading…');
    try {
      const saved = await file.read();
      const writable = !!saved.etag && !saved.mixed;
      editor = new EditorView({
        parent: document.querySelector('#source'),
        doc: saved.text,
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
      session = new FileSession(
        editor,
        file,
        saved,
        { showReview, jump, baseline },
        {
          busy: () => busy,
          pause: pausePreview,
          update: updatePreview,
          saved: afterSave
        }
      );
      outline = mountOutline(editor, rmdSyntax.outlineEntries);
      findButton.disabled = preview.disabled = false;
      if (saved.mixed) return setStatus('Read only · mixed or unsupported line endings', true);
      if (!writable) return setStatus('Read only · Codex did not grant a versioned write.', true);
      setStatus('Ready');
      editor.focus();
    } catch {
      setStatus('Could not read this file from Codex.', true);
    }
  }

  async function baseline() {
    const result = await request('tools/call', { name: 'review_rmd', arguments: {} });
    if (!result.isError) return result._meta;
  }

  function afterSave(openPreview) {
    if (openPreview) setPreview(true);
    if (!pane.hidden && !paused) render();
  }

  function updatePreview(dirty, transferring) {
    const combined = 'Save & Preview';
    button.querySelector('span').textContent = dirty && !pane.hidden && !paused ? combined : 'Save';
    preview.disabled = transferring && pane.hidden;
    preview.querySelector('span').textContent = !pane.hidden
      ? 'Hide preview'
      : dirty
        ? combined
        : 'Preview';
    refresh.disabled = busy || transferring || dirty;
    updatePreviewStatus(dirty);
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
    if (!session) return;
    session.onEdit(change);
    if (change.docChanged) previewJump = null;
    outline.update(change);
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
    if (!reviewBar.hidden && (change.transactions.length || change.viewportChanged))
      labelChanges(editor);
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
      ? document.querySelector('#compare').value === 'disk'
        ? 'Rewrite disk text'
        : 'Rewrite deleted text'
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
      !document.querySelector('dialog[open]') &&
      cm.search.searchPanelOpen(editor.state)
    ) {
      event.preventDefault();
      finder.toggle(editor);
      return;
    }
    if (event.key !== 'F7' || reviewBar.hidden || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    jump(event.shiftKey ? -1 : 1);
  });

  const preview = document.querySelector('#preview');
  const pane = document.querySelector('#pane');
  const frame = pane.querySelector('iframe');
  const progress = document.querySelector('#progress');
  const refresh = document.querySelector('#refresh');
  const errorBox = document.querySelector('#error');
  const theme = document.querySelector('#theme');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let renderer = '';
  let paused = false;

  // A new disk version can contain changed R chunks. Leave the last render
  // visible, but require an explicit refresh before executing that version.
  function pausePreview() {
    if (pane.hidden) return;
    queued = false;
    paused = true;
    errorBox.hidden = true;
  }

  let busy = false,
    queued = false;

  function applyTheme(doc) {
    if (theme.hidden || !doc) return;
    const auto = dark.matches ? 'dark' : 'light';
    doc.documentElement.dataset.bsTheme = theme.value === 'auto' ? auto : theme.value;
  }
  theme.addEventListener('change', () => applyTheme(frame.contentDocument));
  dark.addEventListener('change', () => applyTheme(frame.contentDocument));

  function updatePreviewStatus(dirty) {
    document.querySelector('#hint').textContent = pane.hidden
      ? 'Preview runs R code'
      : paused
        ? 'Refresh runs R'
        : 'Runs R on save';
    if (pane.hidden) return;
    progress.classList.toggle('warn', paused);
    if (paused) {
      progress.textContent = !dirty
        ? 'Preview out of date · Refresh to run R'
        : frame.hidden
          ? 'Preview paused'
          : 'Preview paused · Showing an earlier version';
      return;
    }
    progress.textContent = busy
      ? 'Rendering…'
      : !errorBox.hidden
        ? frame.hidden
          ? 'Preview failed'
          : 'Showing last good preview'
        : !dirty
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
    const node = event.target.closest(previewBlocks);
    const selection = page.getSelection();
    if (!node || selection?.isCollapsed || !selection?.rangeCount) return;
    const selected = selection.getRangeAt(0);
    if (!node.contains(selected.startContainer) || !node.contains(selected.endContainer)) return;

    return { node, selection, selected };
  }
  function editWord(page, event) {
    if (paused || editor.state.readOnly || event.button !== 0 || event.target.closest('math'))
      return;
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
    return !paused && !pane.hidden && !frame.hidden;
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
    paused = false;
    busy = true;
    errorBox.hidden = true;
    session.update();
    try {
      const expected = session.saved.raw;
      const result = await request('tools/call', { name: 'preview_rmd', arguments: { expected } });
      if (pane.hidden || queued || paused) return;
      if (result._meta?.sourceChanged) {
        if (editor.state.readOnly) throw new Error('File changed on disk. Reopen the file.');
        return session.conflict('File changed on disk. Reload & review before previewing.');
      }
      display(previewHtml(result), follow);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally {
      busy = false;
      if (queued && !pane.hidden) {
        queued = false;
        render();
      } else session.update();
    }
  }

  function setPreview(visible) {
    pane.hidden = !visible;
    preview.setAttribute('aria-pressed', String(visible));
    if (!visible) queued = paused = false;
    session.update();
  }

  preview.addEventListener('click', () => {
    if (!pane.hidden) return setPreview(false);
    if (session.dirty) return session.save(true);
    setPreview(true);
    render();
  });
  refresh.addEventListener('click', () => render(false));
})();
