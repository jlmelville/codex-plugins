const { EditorState } = require('@codemirror/state');
const { EditorView, highlightActiveLine } = require('@codemirror/view');
const { connect } = require('./host.cjs');
const {
  review,
  reviewPanel,
  rewriteSlot,
  finder,
  findButton,
  FileSession,
  setStatus,
  mountOutline,
  rememberPlace,
  textPlace,
  showPassage
} = require('./core.cjs');
const { mountPreview } = require('./preview.cjs');
const syntax = require('./syntax.cjs');
const { outlineEntries } = require('./outline.cjs');

async function mount(host, file, initial) {
  const writable = !!initial.etag && !initial.mixed;
  const listeners = [];
  const editor = new EditorView({
    parent: document.querySelector('#source'),
    doc: initial.text,
    extensions: [
      EditorState.readOnly.of(!writable),
      EditorView.editable.of(writable),
      syntax.editing('HTML source'),
      syntax.source,
      review.extensions,
      rewriteSlot.of([]),
      finder.extension,
      highlightActiveLine(),
      EditorView.updateListener.of((change) => listeners.forEach((fn) => fn(change)))
    ]
  });
  const views = reviewPanel.document(editor, syntax.fragment);
  const session = new FileSession(editor, file, initial, { ...views, baseline: host.baseline });
  listeners.push(
    (change) => session.onEdit(change),
    views.update,
    finder.single(editor).onEdit,
    mountOutline(editor, outlineEntries).update,
    mountPreview(editor, host)
  );
  document.querySelector('#reference').onclick = () => {
    const name = document.querySelector('#filename').textContent;
    showPassage(editor.state, outlineEntries(editor.state), name, session.dirty);
  };
  await rememberPlace(host.place, textPlace(session));
  findButton.disabled = false;
  session.finishOpen(
    !initial.etag
      ? 'Read only · no versioned write grant'
      : initial.mixed && 'Read only · mixed or unsupported line endings'
  );
}

function start() {
  const host = connect(async (name, file) => {
    document.querySelector('#filename').textContent = name;
    document.title = name + ' · Web Page Editor';
    setStatus('Reading…');
    try {
      await mount(host, file, await file.read());
    } catch (error) {
      console.error(error);
      setStatus('Unable to open this document.', true);
    }
  });
  host.initialize().catch(() => setStatus('Codex could not start this editor.', true));
}
module.exports = { start };
