function mountOutline(view, entries) {
  const back = document.querySelector('#back');
  const trail = [];
  const picker = outlinePicker(
    (item) => jump(item.at),
    () => entries(view.state),
    (item) => item.start <= view.state.selection.main.head
  );
  const panel = mountOutlinePanel(back, picker, () => view.focus());
  function reveal(selection) {
    const effects = [cm.view.EditorView.scrollIntoView(selection.main, { y: 'center' })];
    for (const pos of new Set([selection.main.anchor, selection.main.head])) {
      const block = view.lineBlockAt(pos);
      if (block.widget) effects.push(cm.merge.uncollapseUnchanged.of(block.from));
    }
    view.dispatch({ selection, effects, userEvent: 'select.outline' });
    view.focus();
  }
  function jump(at, end = at) {
    const selection = cm.state.EditorSelection.single(at, end);
    if (!selection.eq(view.state.selection)) trail.push(view.state.selection);
    back.disabled = !trail.length;
    reveal(selection);
  }
  document.querySelector('#outline').disabled = false;
  back.onclick = () => {
    reveal(trail.pop());
    back.disabled = !trail.length;
  };

  // A location is a selection in the current draft, never a document snapshot.
  function mapTrail(change) {
    if (change.transactions.some((tr) => tr.isUserEvent('input.reload'))) {
      trail.length = 0;
      back.disabled = true;
    } else {
      for (let i = 0; i < trail.length; i++) trail[i] = trail[i].map(change.changes);
    }
  }
  function update(change) {
    if (change.docChanged && trail.length) mapTrail(change);
    if (panel.hidden) return;
    if (change.docChanged) picker.changed(change);
    else if (change.selectionSet) picker.locate();
  }
  return { update, jump };
}
