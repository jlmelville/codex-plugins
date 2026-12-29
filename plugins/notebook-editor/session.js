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
