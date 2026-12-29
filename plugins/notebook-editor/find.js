// Each cell owns a CodeMirror document and a separate undo history. Keep
// one search cursor across their current Markdown, including hidden cells.
// eslint-disable-next-line max-lines-per-function -- Per-tab scope for the nested handlers.
function mountFinder(reveal) {
  const bar = $('#findBar'),
    field = $('#query'),
    button = $('#find');
  const previous = bar.querySelector('[data-prev]'),
    next = bar.querySelector('[data-next]');
  const count = bar.querySelector('output'),
    matchCase = $('#matchCase');
  const paint = cm.state.StateEffect.define();
  const extension = cm.state.StateField.define({
    create: () => cm.view.Decoration.none,
    update: (value, tr) =>
      tr.effects.find((effect) => effect.is(paint))?.value ??
      (tr.docChanged ? cm.view.Decoration.none : value),
    provide: (f) => EditorView.decorations.from(f)
  });
  const mark = cm.view.Decoration.mark({ class: 'cm-searchMatch' });
  const current = cm.view.Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });
  let hits = [],
    selected = -1,
    timer,
    pending = false;
  const ranges = new Map();

  function highlight(cell) {
    if (!cell) return;
    const spans = (ranges.get(cell) || []).map((hit) =>
      (hit === hits[selected] ? current : mark).range(hit.from, hit.to)
    );
    cell.view.dispatch({ effects: paint.of(cm.view.Decoration.set(spans)) });
  }

  function report() {
    previous.disabled = next.disabled = !hits.length;
    count.textContent = !field.value
      ? ''
      : !hits.length
        ? 'No matches'
        : selected < 0
          ? hits.length + (hits.length === 1 ? ' match' : ' matches')
          : selected + 1 + ' of ' + hits.length;
  }

  function refresh() {
    const affected = new Set(ranges.keys());
    ranges.clear();
    hits = [];
    selected = -1;
    const query = new cm.search.SearchQuery({
      search: field.value,
      literal: true,
      caseSensitive: matchCase.checked
    });
    if (!bar.hidden && query.valid) {
      for (const cell of cells.values()) {
        const found = Array.from(query.getCursor(cell.view.state), ({ from, to }) => ({
          cell,
          from,
          to
        }));
        if (!found.length) continue;
        ranges.set(cell, found);
        affected.add(cell);
        for (const hit of found) hits.push(hit);
      }
    }
    for (const cell of affected) highlight(cell);
    report();
  }

  function move(direction) {
    clearTimeout(timer);
    if (!hits.length) return;
    const old = hits[selected];
    if (old) selected = (selected + direction + hits.length) % hits.length;
    else {
      const index = activeCell?.index ?? -1,
        start = activeCell?.view.state.selection.main.from ?? 0;
      selected =
        direction < 0
          ? hits.findLastIndex(
              (h) => h.cell.index < index || (h.cell.index === index && h.to <= start)
            )
          : hits.findIndex(
              (h) => h.cell.index > index || (h.cell.index === index && h.from >= start)
            );
      if (selected < 0) selected = direction < 0 ? hits.length - 1 : 0;
    }
    const hit = hits[selected];
    if (old && old.cell !== hit.cell) highlight(old.cell);
    highlight(hit.cell);
    reveal(hit.cell, hit.from, hit.to, false);
    field.focus({ preventScroll: true });
    report();
  }

  function search() {
    clearTimeout(timer);
    refresh();
    if (hits.length) timer = setTimeout(() => move(0), 150);
  }

  function toggle() {
    clearTimeout(timer);
    bar.hidden = !bar.hidden;
    button.setAttribute('aria-expanded', String(!bar.hidden));
    if (bar.hidden) {
      refresh();
      if (activeCell && !activeCell.row.hidden) activeCell.view.focus();
      else button.focus();
      return;
    }
    const state = activeCell?.view.state;
    if (state) {
      const { from, to } = state.selection.main;
      const text = state.sliceDoc(from, to);
      if (text && text.length < 200 && !text.includes('\n')) field.value = text;
    }
    field.focus();
    field.select();
    search();
  }

  function onEdit(cell, change) {
    if (bar.hidden) return;
    if (change.docChanged) {
      clearTimeout(timer);
      // Dispatching decorations from a CodeMirror update listener is reentrant.
      // A reload can replace many cells in this same turn.
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        refresh();
      });
    } else if (change.selectionSet && cell.view.hasFocus) {
      const hit = hits[selected],
        { from, to } = change.state.selection.main;
      if (hit && (cell !== hit.cell || from !== hit.from || to !== hit.to)) {
        selected = -1;
        queueMicrotask(() => {
          highlight(hit.cell);
          report();
        });
      }
    }
  }

  button.onclick = toggle;
  field.oninput = search;
  field.onblur = () => clearTimeout(timer);
  matchCase.onchange = search;
  previous.onclick = () => move(-1);
  next.onclick = () => move(1);
  bar.querySelector('[data-close]').onclick = toggle;
  field.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    }
  };
  document.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      !bar.hidden &&
      !document.querySelector('dialog[open]')
    ) {
      event.preventDefault();
      toggle();
    }
  });
  return { extension, onEdit };
}
