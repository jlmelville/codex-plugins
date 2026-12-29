const { review, finder, labelChanges } = require('./core.cjs');
const { fragment } = require('./syntax.cjs');
const { EditorView } = require('@codemirror/view');
const { undo, undoDepth } = require('@codemirror/commands');
const { searchPanelOpen } = require('@codemirror/search');

function changeControls(editor) {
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
        if (action === 'rewrite') {
          review.openRewrite(editor.state, chunk, fragment, (text) => decide(chunk, action, text));
        } else decide(chunk, action);
      };
      group.append(control);
    }
    return group;
  }

  return controls;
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

function shortcuts(editor, reviewBar) {
  document.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      editor &&
      !document.querySelector('dialog[open]') &&
      searchPanelOpen(editor.state)
    ) {
      event.preventDefault();
      finder.toggle(editor);
      return;
    }
    if (event.key !== 'F7' || reviewBar.hidden || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    jump(editor, event.shiftKey ? -1 : 1);
  });
}
function mountReview(editor) {
  const reviewButton = document.querySelector('#review');
  const reviewBar = document.querySelector('#reviewBar');
  const compact = document.querySelector('#compact');
  const previous = document.querySelector('#previous');
  const next = document.querySelector('#next');
  const undoButton = document.querySelector('#undo');
  const controls = changeControls(editor);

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
  shortcuts(editor, reviewBar);
  return { update, showReview, jump: (direction) => jump(editor, direction) };
}
module.exports = { mountReview };
