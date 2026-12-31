// The outer view owns the location, the inner editor owns an independent
// history. Parking the same element outside the viewport keeps its text
// and the open-dialog save guard intact if CodeMirror recycles the block.
const rewriteSlot = new cm.state.Compartment();
class RewriteWidget extends cm.view.WidgetType {
  constructor(panel) {
    super();
    this.panel = panel;
  }
  toDOM() {
    const block = document.createElement('div');
    block.className = 'rewriteSlot';
    block.append(this.panel);
    return block;
  }
  destroy(block) {
    if (block.contains(this.panel)) document.body.append(this.panel);
  }
}

function rewriteLocation(panel, pos) {
  const { Decoration, EditorView } = cm.view;
  const widget = new RewriteWidget(panel);
  const block = Decoration.widget({ widget, block: true, side: -2 }).range(pos);
  return rewriteSlot.reconfigure([
    EditorView.decorations.of(Decoration.set([block])),
    cm.state.Prec.highest([cm.state.EditorState.readOnly.of(true), EditorView.editable.of(false)])
  ]);
}

function rewriteBox(panel, title, passage, state, fragment) {
  const { a, b, before, after } = passage;
  const { text, offset, wrap } = review.rewriteText(before, after);
  const doc = after ? state.doc : state.field(review.baseline);
  const from = (after ? b : a) + offset;
  const apply = panel.querySelector('#applyRewrite');
  const { EditorView, keymap } = cm.view;
  const { history, historyKeymap, standardKeymap } = cm.commands;
  panel.querySelector('#rewriteTitle').textContent = title;
  const original = panel.querySelector('#rewriteOriginal');
  original.hidden = !before || !after;
  original.textContent = original.hidden ? '' : 'Original\n' + before;
  apply.disabled = !text.trim();
  const box = new EditorView({
    parent: panel.querySelector('#rewriteText'),
    doc: text,
    extensions: [
      EditorView.contentAttributes.of({
        'aria-label': title,
        tabindex: '0',
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
        autocomplete: 'off'
      }),
      EditorView.lineWrapping,
      history(),
      keymap.of([...historyKeymap, ...standardKeymap]),
      fragment(doc, from, from + text.length),
      EditorView.updateListener.of((change) => {
        if (change.docChanged) apply.disabled = !change.state.doc.toString().trim();
      })
    ]
  });
  return { box, apply, wrap, original };
}

function rewriteKeys(event, apply, cancel) {
  if (event.isComposing) return;
  if (event.key === 'Escape') cancel.click();
  else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) apply.click();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

function editPassage(view, chunk, fragment, decide, cellNumber, part) {
  const panel = document.querySelector('#rewrite');
  const state = view.state;
  const passage = part ?? review.passage(state, chunk);
  const disk = document.querySelector('#compare').value === 'disk';
  const title = !passage.after
    ? disk
      ? 'Rewrite disk text'
      : 'Rewrite deleted text'
    : passage.before
      ? 'Rewrite change'
      : 'Rewrite addition';
  const label = cellNumber ? title + ' · Cell ' + cellNumber : title;
  const cancel = panel.querySelector('#cancelRewrite');
  const { box, apply, wrap, original } = rewriteBox(panel, label, passage, state, fragment);
  const paused = Array.from(
    document.querySelectorAll(
      'header,#reviewBar,#findBar,#changeList,#locations,#readingNotes,#cells>article'
    )
  ).filter((el) => !el.contains(view.dom));
  for (const el of paused) el.inert = true;
  view.dispatch({ effects: rewriteLocation(panel, chunk.fromB) });
  const shortcut = (event) => rewriteKeys(event, apply, cancel);
  function finish(value) {
    panel.close();
    panel.removeEventListener('keydown', shortcut, true);
    apply.onclick = cancel.onclick = null;
    original.textContent = '';
    box.destroy();
    view.dispatch({ effects: rewriteSlot.reconfigure([]) });
    for (const el of paused) el.inert = false;
    if (value === undefined) {
      view.focus();
      if (view.state.doc === state.doc) {
        view.dispatch({ selection: state.selection, scrollIntoView: true });
      }
    } else decide(chunk, 'rewrite', value, part);
  }
  cancel.onclick = () => finish();
  apply.onclick = () => {
    if (view.state.doc !== state.doc || !review.chunks(view.state).includes(chunk)) {
      panel.querySelector('#rewriteTitle').textContent =
        'Comparison changed. Copy your wording before cancelling.';
      return;
    }
    finish(wrap(box.state.doc.toString()));
  };
  panel.addEventListener('keydown', shortcut, true);
  panel.show();
  box.focus();
  panel.scrollIntoView({ block: 'nearest' });
}

// CodeMirror creates two control slots per group. Resolve the current
// position on click because edits above the group can move it.
function passageControls(view, type, fragment, decide, cellNumber) {
  const group = document.createElement('span');
  if (type === 'accept') group.append(document.createElement('small'));
  for (const action of type === 'accept' ? ['keep', 'rewrite'] : ['restore']) {
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.action = action;
    control.textContent = { keep: 'Keep', rewrite: 'Rewrite', restore: 'Restore original' }[action];
    control.onclick = () => {
      if (view.state.readOnly || document.querySelector('dialog[open]')) return;
      const pos = view.posAtDOM(control);
      const chunk = review.chunks(view.state).find((c) => c.fromB === pos);
      if (!chunk) return;
      if (action === 'rewrite') editPassage(view, chunk, fragment, decide, cellNumber);
      else decide(chunk, action);
    };
    group.append(control);
  }
  return group;
}
