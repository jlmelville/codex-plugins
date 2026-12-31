const $ = (selector) => document.querySelector(selector);
const { EditorView, keymap, placeholder } = cm.view;
const { history: editHistory, historyKeymap, standardKeymap } = cm.commands;
const cells = new Map(),
  dirty = new Set();
let revision,
  transferring = '',
  writable = false;
if (!navigator.platform.startsWith('Mac')) $('kbd').textContent = 'Ctrl+S';
let activeCell = null;

function firstVisibleCell() {
  const edge = $('main').getBoundingClientRect().top;
  return Array.from(cells.values()).find(
    (cell) => !cell.row.hidden && cell.row.getBoundingClientRect().bottom > edge
  );
}

// Indices are meaningful only in the same revision. After a disk change,
// relocate by a unique cell ID and leave the old text selection behind.
function notebookPlace(file) {
  const scroller = $('main');
  function stable() {
    return !transferring && !file.blocked && !file.pending() && !file.organizer.active;
  }
  function capture() {
    if (!stable() || !$('#reviewBar').hidden) return null;
    const position = {
      revision: placeStamp(revision),
      source: Math.max(0, Math.round(scroller.scrollTop))
    };
    const cell = activeCell ?? firstVisibleCell();
    if (cell) {
      position.cell = cell.index;
      if (cell.id && file.layout) position.identity = placeStamp(cell.id);
    }
    if (activeCell) {
      const { anchor, head } = activeCell.view.state.selection.main;
      Object.assign(position, { anchor, head });
    }
    return position;
  }
  function restore(position) {
    if (!stable() || activeCell) return false;
    if (position.revision !== placeStamp(revision)) {
      if (file.layout && position.identity !== undefined) {
        const matches = file.data.cells.filter((row) => placeStamp(row.id) === position.identity);
        if (matches.length === 1)
          cells.get(matches[0].index)?.row.scrollIntoView({ block: 'start' });
      }
      return false;
    }
    const cell = cells.get(position.cell);
    const { anchor, head } = position;
    if (cell && Math.max(anchor, head) <= cell.view.state.doc.length) {
      activeCell = cell;
      cell.view.dispatch({
        selection: { anchor, head },
        annotations: cm.state.Transaction.addToHistory.of(false)
      });
      cell.view.focus();
    }
    scroller.scrollTop = position.source ?? 0;
    return true;
  }
  return { scroller, capture, restore };
}
