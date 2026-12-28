const { review, finder } = require('./core.cjs');
const { editing, fragment } = require('./syntax.cjs');
const { EditorView } = require('@codemirror/view');
const { undo, undoDepth } = require('@codemirror/commands');
const { searchPanelOpen } = require('@codemirror/search');
function editPassage(editor, rewrite, chunk, decide) {
  const replacement = document.querySelector('#rewriteText');
  const { a, b, before, after } = review.passage(editor.state, chunk);
  const deletion = !after;
  const title = deletion ? 'Rewrite deleted text' : before ? 'Rewrite change' : 'Rewrite addition';
  document.querySelector('#rewriteTitle').textContent = title;
  const { text, offset, wrap } = review.rewriteText(before, after);
  const doc = deletion ? editor.state.field(review.baseline) : editor.state.doc;
  const from = (deletion ? a : b) + offset;
  const box = new EditorView({
    parent: replacement,
    doc: text,
    extensions: [editing(title), fragment(doc, from, from + text.length)]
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
  rewrite.onkeydown = (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
      event.preventDefault();
      apply.click();
    }
  };
  rewrite.showModal();
  box.focus();
}

function changeControls(editor, rewrite) {
  function decide(chunk, action, text) {
    const transaction = review.resolve(editor.state, chunk, action, text);
    if (transaction) editor.dispatch(transaction);
    editor.focus();
  }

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
        if (action === 'rewrite') editPassage(editor, rewrite, chunk, decide);
        else decide(chunk, action);
      };
      group.append(control);
    }
    return group;
  }

  return controls;
}
// Buttons are built by CodeMirror before they have a document position.
// Label the mounted ones after layout, including newly scrolled-in passages.
function labelChanges(editor) {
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

function jump(editor, direction) {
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
}

function shortcuts(editor, reviewBar, rewrite) {
  document.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      editor &&
      !rewrite.open &&
      searchPanelOpen(editor.state)
    ) {
      event.preventDefault();
      finder.toggle(editor);
      return;
    }
    if (event.key !== 'F7' || reviewBar.hidden || rewrite.open) return;
    event.preventDefault();
    jump(editor, event.shiftKey ? -1 : 1);
  });
}
function mountReview(editor, host, opened) {
  const reviewButton = document.querySelector('#review');
  const reviewBar = document.querySelector('#reviewBar');
  const compact = document.querySelector('#compact');
  const previous = document.querySelector('#previous');
  const next = document.querySelector('#next');
  const undoButton = document.querySelector('#undo');
  const rewrite = document.querySelector('#rewrite');
  document.querySelector('#cancelRewrite').onclick = () => rewrite.close();
  const controls = changeControls(editor, rewrite);

  function update(change) {
    if (!reviewBar.hidden && change.transactions.length) {
      const count = review.chunks(change.state).length;
      document.querySelector('#remaining').textContent = count ? count + ' left' : 'All reviewed';
      previous.disabled = next.disabled = count === 0;
      undoButton.disabled = change.state.readOnly || !undoDepth(change.state);
    }
    if (!reviewBar.hidden && (change.transactions.length || change.viewportChanged))
      labelChanges(editor);
  }
  function showReview(enabled) {
    reviewBar.hidden = !enabled;
    reviewButton.setAttribute('aria-pressed', String(enabled));
    editor.dispatch(review.toggle(editor.state, enabled, compact.checked, controls));
  }

  reviewButton.onclick = async () => {
    if (!reviewBar.hidden) return showReview(false);
    if (!editor.state.field(review.baseline)) {
      reviewButton.disabled = true;
      let meta;
      try {
        meta = await host.baseline();
      } catch {
        /* Fall back to the text at open. */
      }
      const git = typeof meta?.original === 'string' && typeof meta.revision === 'string';
      document.querySelector('#compare').textContent = git
        ? 'Git · ' + meta.revision.slice(0, 8)
        : 'No Git version · Compared with text at open';
      editor.dispatch(review.start(git ? meta.original : opened));
      reviewButton.disabled = false;
    }
    showReview(true);
    jump(editor, 0);
  };
  compact.onchange = () => {
    showReview(true);
    if (compact.checked) jump(editor, 0);
  };
  previous.onclick = () => jump(editor, -1);
  next.onclick = () => jump(editor, 1);
  undoButton.onclick = () => {
    undo(editor);
    editor.focus();
  };
  shortcuts(editor, reviewBar, rewrite);
  reviewButton.disabled = false;
  return update;
}
module.exports = { mountReview };
