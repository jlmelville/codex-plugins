// A cell with introductory prose needs a way back to its start, even
// when its first heading appears much further down.
function cellLocations(cell) {
  const source = cell.view.state.doc.toString();
  const first = rmdSyntax.markdown.parse(source).topNode.firstChild;
  const number = String(cell.index + 1);
  const reference = 'Cell ' + number;
  const entries = [];
  for (let node = first; node; node = node.nextSibling) {
    const heading = headingLocation(source, node);
    if (heading) {
      entries.push({
        cell,
        reference,
        number,
        kind: 'H' + heading.level,
        title: heading.title,
        start: node.from,
        at: heading.at
      });
    }
  }
  if (!entries.length || entries[0].start !== first.from) {
    const line = source.trimStart().split('\n', 1)[0];
    const title = line.length > 64 ? line.slice(0, 64) + '…' : line || 'Empty cell';
    entries.unshift({ cell, reference, number, kind: '¶', title, start: 0, at: 0 });
  }
  return entries;
}

// Keep parsing local to the changed cell. Reuse results for the other drafts.
function notebookLocations() {
  const cache = new Map();
  return () => {
    const entries = [];
    for (const cell of cells.values()) {
      const doc = cell.view.state.doc;
      const cached = cache.get(cell);
      if (cached?.doc !== doc || cached.index !== cell.index)
        cache.set(cell, { doc, index: cell.index, entries: cellLocations(cell) });
      entries.push(...cache.get(cell).entries);
    }
    return entries;
  };
}

function mountOutline(reveal) {
  const back = $('#back');
  const trail = [];
  function jump({ cell, at }) {
    const prior = activeCell ?? firstVisibleCell() ?? cells.values().next().value;
    const selection = prior.view.state.selection;
    if (cell !== prior || !selection.main.empty || at !== selection.main.head)
      trail.push({ cell: prior, selection });
    back.disabled = !trail.length;
    reveal(cell, at);
  }
  const picker = outlinePicker(
    jump,
    notebookLocations(),
    (item) => item.cell === activeCell && item.start <= activeCell.view.state.selection.main.head
  );
  const panel = mountOutlinePanel(back, picker, (button) => {
    if (activeCell && !activeCell.row.hidden) activeCell.view.focus();
    else button.focus();
  });
  back.onclick = () => {
    const { cell, selection } = trail.pop();
    back.disabled = !trail.length;
    reveal(cell, selection.main.anchor, selection.main.head);
  };

  function onEdit(cell, change) {
    if (change.docChanged) {
      if (change.transactions.some((tr) => tr.isUserEvent('input.reload'))) {
        trail.length = 0;
        back.disabled = true;
      } else {
        for (const point of trail) {
          if (point.cell === cell) point.selection = point.selection.map(change.changes);
        }
      }
      if (!panel.hidden) picker.changed(change, cell);
    } else if (!panel.hidden && (change.selectionSet || change.focusChanged)) picker.locate();
  }
  return { onEdit, hasTrail: () => !!trail.length };
}
