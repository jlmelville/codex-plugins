(() => {
  const { EditorState } = cm.state;
  const { EditorView, keymap } = cm.view;
  const { history: editHistory, historyKeymap, standardKeymap } = cm.commands;
  let editor, session, outline, search, views, plain;
  const button = document.querySelector('#save');
  const request = connectHost(
    'rmd-editor',
    (selected) => {
      if (!/\.(rmd|md|markdown)$/i.test(selected?.name) || !selected.resourceUri) {
        setStatus('Select a Markdown or R Markdown file.', true);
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
    const isPlain = !/\.rmd$/i.test(name);
    const format = isPlain ? 'Markdown' : 'R Markdown';
    document.title = name + ' · ' + format + ' Editor';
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
          editing(format + ' source'),
          rmdSyntax.source,
          review.extensions,
          rewriteSlot.of([]),
          finder.extension,
          EditorView.updateListener.of(onEdit)
        ]
      });
      editor.scrollDOM.addEventListener('scroll', () => scheduleFollow());
      if (isPlain)
        plain = markdownPreview(editor, frame, request, editWord, () => {
          landmarks = null;
          scheduleFollow(useCaret);
        });
      views = reviewPanel.document(editor, rmdSyntax.fragment, reviewParts);
      session = new FileSession(
        editor,
        file,
        saved,
        { ...views, baseline, updateReload: mountToolbar(editor) },
        plain || {
          busy: () => busy,
          pause: pausePreview,
          update: updatePreview,
          saved: afterSave
        }
      );
      outline = mountOutline(editor, rmdSyntax.outlineEntries);
      if (plain && writable) mountFormat(editor, session, request);
      search = finder.single(editor);
      mountNotes(editor, outline.jump, (args = {}) =>
        request('tools/call', { name: 'rmd_notes', arguments: args })
      );
      await rememberPlace(
        (args) => request('tools/call', { name: 'rmd_place', arguments: args }),
        textPlace(session)
      );
      findButton.disabled = false;
      session.finishOpen(
        saved.mixed
          ? 'Read only · mixed or unsupported line endings'
          : !writable && 'Read only · Codex did not grant a versioned write.'
      );
    } catch {
      setStatus('Could not read this file from Codex.', true);
    }
  }

  document.querySelector('#reference').onclick = () => {
    const name = document.querySelector('#filename').textContent;
    showPassage(editor.state, rmdSyntax.outlineEntries(editor.state), name, session.dirty);
  };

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
  const reviewBar = document.querySelector('#reviewBar');
  const compact = document.querySelector('#compact');

  function onEdit(change) {
    if (!session) return;
    if (change.docChanged && draft) draftState = draft(editor.state);
    session.onEdit(change);
    search.onEdit(change);
    if (change.docChanged) previewJump = null;
    outline.update(change);
    views.update(change);
    updateNavigation(change);
  }
  function updateNavigation(change) {
    if (change.docChanged || change.geometryChanged || change.heightChanged) landmarks = null;
    if (change.selectionSet || change.docChanged || change.geometryChanged) {
      scheduleFollow(change.selectionSet || change.docChanged);
    }
  }

  const preview = document.querySelector('#preview');
  const pane = document.querySelector('#pane');
  const following = mountPanes(() => scheduleFollow());
  const frame = pane.querySelector('iframe');
  const progress = document.querySelector('#progress');
  const refresh = document.querySelector('#refresh');
  const errorBox = document.querySelector('#error');
  const theme = document.querySelector('#theme');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let renderer = '';
  let paused = false;
  let draft,
    draftState = null;

  function clearDraft() {
    if (draftState) draft();
    draft = null;
    draftState = null;
    landmarks = null;
  }

  // A new disk version can contain changed R chunks. Leave the last render
  // visible, but require an explicit refresh before executing that version.
  function pausePreview() {
    if (pane.hidden) return;
    clearDraft();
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
    const label = previewLabel(dirty);
    if (progress.textContent !== label) progress.textContent = label;
  }

  function previewLabel(dirty) {
    if (paused) {
      if (!dirty) return 'Preview out of date · Refresh to run R';
      return frame.hidden ? 'Preview paused' : 'Preview paused · Showing an earlier version';
    }
    if (draftState) {
      const label = draftState === 'partial' ? 'Partial draft' : 'Draft';
      return label + (busy ? ' · Rendering…' : ' · Save to render');
    }
    if (busy) return 'Rendering…';
    if (!errorBox.hidden) return frame.hidden ? 'Preview failed' : 'Showing last good preview';
    return dirty ? 'Save to update preview' : renderer + ' · Up to date';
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
      views.showReview(true, false);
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
  function canFollow() {
    return following() && !paused && !pane.hidden && !frame.hidden;
  }
  function followSource() {
    pendingScroll = 0;
    const page = frame.contentDocument;
    if (!canFollow() || !page?.scrollingElement) return;
    if (previewJump === editor.state.selection.main.head) return;
    landmarks ??= landmarksFor(page, editor);
    scrollPreview(editor, page.scrollingElement, landmarks.points, useCaret, changesOnly());
  }

  function scheduleFollow(caret = false) {
    if (!canFollow()) return;
    useCaret = caret;
    pendingScroll ||= requestAnimationFrame(followSource);
  }
  function display(html, follow, source) {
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
      if (!paused && !pane.hidden) {
        draft = proseDraft(page, source);
        draftState = draft(editor.state);
        updatePreviewStatus(session.dirty);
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
      previewReady(page.scrollingElement);
      if (follow) scheduleFollow(useCaret);
    };
    draft = null;
    draftState = null;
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
      const { raw: expected, text } = session.saved;
      const result = await request('tools/call', { name: 'preview_rmd', arguments: { expected } });
      if (pane.hidden || queued || paused) return;
      if (result._meta?.sourceChanged) {
        if (editor.state.readOnly) throw new Error('File changed on disk. Reopen the file.');
        return session.conflict('File changed on disk. Reload & review before previewing.');
      }
      display(previewHtml(result), follow, text);
    } catch (error) {
      clearDraft();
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
    if (!visible) {
      clearDraft();
      queued = paused = false;
    }
    session.update();
  }

  preview.addEventListener('click', () => {
    if (!pane.hidden) return setPreview(false);
    if (plain) return setPreview(true);
    if (session.dirty) return session.save(true);
    setPreview(true);
    render();
  });
  refresh.addEventListener('click', () => (plain ? plain.refresh() : render(false)));
})();
