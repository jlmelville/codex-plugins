const { EditorState } = require('@codemirror/state');
const { EditorView, highlightActiveLine } = require('@codemirror/view');
const { connect } = require('./host.cjs');
const { review, finder, findButton } = require('./core.cjs');
const { mountReview } = require('./review-ui.cjs');
const { mountPreview } = require('./preview.cjs');
const syntax = require('./syntax.cjs');

function status(label, warn = false) {
  const line = document.querySelector('#status');
  line.textContent = label;
  line.classList.toggle('warn', warn);
}

function mountSave(editor, host, opened, newline, etag) {
  const button = document.querySelector('#save');
  const source = () => editor.state.doc.toString();
  if (!navigator.platform.startsWith('Mac')) button.querySelector('kbd').textContent = 'Ctrl+S';
  let saved = opened,
    saving = false,
    conflict = false;
  function update() {
    const dirty = saved !== source();
    button.disabled = saving || conflict || !etag || !dirty;
    if (!saving && !conflict) status(dirty ? 'Unsaved' : 'Saved');
  }
  async function save() {
    if (button.disabled) return;
    const draft = source();
    saving = true;
    update();
    status('Saving…');
    try {
      const result = await host.write(draft.replaceAll('\n', newline), etag);
      if (result.outcome === 'conflict') {
        conflict = true;
        status('File changed on disk. Copy your draft before reopening.', true);
      } else if (result.outcome === 'saved' && result.etag) {
        saved = draft;
        etag = result.etag;
      } else throw Error();
    } catch {
      saving = false;
      update();
      status('Save failed. Your draft is still here.', true);
      return;
    }
    saving = false;
    update();
  }
  button.onclick = save;
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!document.querySelector('#rewrite').open) save();
    }
  });
  return update;
}

function mount(host, { text, etag }) {
  const opened = text.replaceAll('\r\n', '\n');
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const writable =
    !!etag &&
    !/\r/.test(opened) &&
    !(newline === '\r\n' && text.replaceAll('\r\n', '').includes('\n'));
  const listeners = [];
  const editor = new EditorView({
    parent: document.querySelector('#source'),
    doc: opened,
    extensions: [
      EditorState.readOnly.of(!writable),
      EditorView.editable.of(writable),
      syntax.editing('HTML source'),
      syntax.source,
      review.extensions,
      finder.extension,
      highlightActiveLine(),
      EditorView.updateListener.of((change) => listeners.forEach((fn) => fn(change)))
    ]
  });
  const updateSave = mountSave(editor, host, opened, newline, writable && etag);
  listeners.push(
    (change) => {
      if (change.docChanged) updateSave();
    },
    mountReview(editor, host, opened),
    mountPreview(editor, host)
  );
  findButton.onclick = () => finder.toggle(editor);
  findButton.disabled = false;
  status(
    writable
      ? 'Ready'
      : etag
        ? 'Read only · mixed or unsupported line endings'
        : 'Read only · no versioned write grant',
    !writable
  );
  editor.focus();
}

function start() {
  const host = connect(async (file) => {
    document.querySelector('#filename').textContent = file.name;
    document.title = file.name + ' · Web Page Editor';
    status('Reading…');
    try {
      mount(host, await host.read());
    } catch (error) {
      console.error(error);
      status('Unable to open this document.', true);
    }
  });
  host.initialize().catch(() => status('Codex could not start this editor.', true));
}
module.exports = { start };
