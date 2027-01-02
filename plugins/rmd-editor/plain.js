function markdownLabels(toggle, refresh) {
  const search = document.querySelector('#filterOutline');
  search.placeholder = 'Search headings';
  search.setAttribute('aria-label', search.placeholder);
  document.querySelector('#destinations').setAttribute('aria-label', 'Headings');
  document.querySelector('#hint').textContent = 'Preview runs no code';
  toggle.removeAttribute('aria-describedby');
  toggle.title = 'Preview the draft without saving';
  refresh.title = 'Render the current draft again';
}

// Plain Markdown follows the draft. Saving, reloading and rendering are
// independent because this renderer never reads the file or runs its code.
function markdownPreview(editor, frame, request, editWord, ready) {
  const pane = document.querySelector('#pane');
  const toggle = document.querySelector('#preview');
  const refresh = document.querySelector('#refresh');
  const progress = document.querySelector('#progress');
  const error = document.querySelector('#error');
  markdownLabels(toggle, refresh);

  function display(html) {
    const page = frame.contentDocument;
    if (frame.hidden) {
      page.head.append(document.querySelector('#markdownTheme').content.cloneNode(true));
      page.addEventListener('dblclick', (event) => editWord(page, event));
      frame.hidden = false;
    }
    // Keep the same scroll container across edits, including with Follow off.
    page.body.replaceChildren(passiveMarkdown(html));
    previewReady(page.scrollingElement);
    ready();
  }

  function showResult(result) {
    if (typeof result._meta?.html !== 'string')
      throw new Error(result.content?.[0]?.text || 'Markdown preview unavailable.');
    display(result._meta.html);
  }

  let latest, timer, running;
  async function render() {
    timer = null;
    if (running || pane.hidden) return;
    running = true;
    const doc = latest;
    try {
      const result = await request('tools/call', {
        name: 'preview_markdown',
        arguments: { text: doc.toString() }
      });
      if (doc !== latest) return;
      showResult(result);
      progress.textContent = 'Live preview';
    } catch (failure) {
      if (doc !== latest) return;
      error.textContent = failure.message;
      error.hidden = false;
      progress.textContent = frame.hidden ? 'Preview failed' : 'Showing an earlier draft';
    } finally {
      running = false;
      refresh.disabled = false;
      if (latest && doc !== latest && !timer) render();
    }
  }
  function schedule(delay) {
    clearTimeout(timer);
    latest = editor.state.doc;
    refresh.disabled = true;
    error.hidden = true;
    progress.textContent = 'Rendering…';
    timer = setTimeout(render, delay);
  }
  function update() {
    toggle.disabled = false;
    toggle.querySelector('span').textContent = pane.hidden ? 'Preview' : 'Hide preview';
    if (pane.hidden) {
      clearTimeout(timer);
      latest = null;
    } else if (latest !== editor.state.doc) schedule(latest ? 180 : 0);
  }
  return { update, refresh: () => schedule(0) };
}
