// One source for documents, one per Markdown cell for notebooks. Offsets refer
// to the live CodeMirror draft, including folds but excluding review widgets.
function findMatches(sources, options, scope) {
  const literal = (s) => (options.caseSensitive ? s : s.toLowerCase());
  const wanted = literal(options.search);
  // CodeMirror's compatibility normalization can also match ² for 2, or
  // just part of a ligature. Only offer literal source text for replacement.
  const query = new cm.search.SearchQuery({
    ...options,
    literal: true,
    test: (text) => literal(text) === wanted
  });
  const hits = [];
  if (!query.valid) return hits;
  for (const source of sources) {
    if (scope && source !== scope.source) continue;
    const state = source.view.state;
    for (const { from, to } of query.getCursor(state, scope?.from, scope?.to))
      hits.push({ source, from, to });
  }
  return hits;
}

function matchIndex(hits, active, direction) {
  const index = active?.index ?? -1;
  const range = active?.view.state.selection.main;
  if (direction < 0) {
    const at = hits.findLastIndex(
      (h) => h.source.index < index || (h.source === active && h.to <= range.from)
    );
    return at < 0 ? hits.length - 1 : at;
  }
  const at = hits.findIndex(
    (h) =>
      h.source.index > index ||
      (h.source === active && h.from >= (direction ? range.to : range.from))
  );
  return Math.max(0, at);
}

function revealMatch({ view }, from, to) {
  const selection = cm.state.EditorSelection.single(from, to);
  const effects = [cm.view.EditorView.scrollIntoView(selection.main, { y: 'center' })];
  const block = view.lineBlockAt(from);
  if (block.widget) effects.push(cm.merge.uncollapseUnchanged.of(block.from));
  view.dispatch({ selection, effects, userEvent: 'select.search' });
}

const finder = (() => {
  const paint = cm.state.StateEffect.define();
  const { Decoration } = cm.view;
  const extension = cm.state.StateField.define({
    create: () => Decoration.none,
    update: (value, tr) =>
      tr.effects.find((e) => e.is(paint))?.value ?? (tr.docChanged ? Decoration.none : value),
    provide: (f) => cm.view.EditorView.decorations.from(f)
  });
  const mark = Decoration.mark({ class: 'cm-searchMatch' });
  const current = Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' });

  function highlights() {
    const ranges = new Map();
    function draw(source, selected) {
      const spans = (ranges.get(source) ?? []).map((hit) =>
        (hit === selected ? current : mark).range(hit.from, hit.to)
      );
      source.view.dispatch({ effects: paint.of(Decoration.set(spans)) });
    }
    function refresh(hits, selected) {
      const affected = new Set(ranges.keys());
      ranges.clear();
      for (const hit of hits) {
        if (!ranges.has(hit.source)) ranges.set(hit.source, []);
        ranges.get(hit.source).push(hit);
        affected.add(hit.source);
      }
      for (const source of affected) draw(source, selected);
    }
    return { draw, refresh };
  }

  function controls(bar) {
    const field = bar.querySelector('input');
    const matchCase = bar.querySelector('#matchCase');
    const word = bar.querySelector('#wholeWord');
    const limit = bar.querySelector('#inSelection');
    const previous = bar.querySelector('[data-prev]');
    const next = bar.querySelector('[data-next]');
    const count = bar.querySelector('output');
    function report(total, index) {
      previous.disabled = next.disabled = !total;
      count.textContent = !field.value
        ? ''
        : !total
          ? 'No matches'
          : index < 0
            ? total + (total === 1 ? ' match' : ' matches')
            : index + 1 + ' of ' + total;
    }
    function options() {
      return { search: field.value, caseSensitive: matchCase.checked, wholeWord: word.checked };
    }
    function bind(search, move, cancel) {
      field.oninput = search;
      field.onblur = cancel;
      matchCase.onchange = word.onchange = limit.onchange = search;
      previous.onclick = () => move(-1);
      next.onclick = () => move(1);
      field.onkeydown = (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        move(event.shiftKey ? -1 : 1);
      };
    }
    return { field, limit, options, report, bind };
  }

  // Keep the original range while Find visits individual matches. Never
  // silently broaden a scoped replacement after a deletion or disk reload.
  function selectionScope(limit) {
    let range;
    function capture(source) {
      const selection = source?.view.state.selection.main;
      range =
        selection && !selection.empty ? { source, from: selection.from, to: selection.to } : null;
      limit.disabled = !range;
      if (range && range.to - range.from < 200) {
        const text = source.view.state.sliceDoc(range.from, range.to);
        if (!text.includes('\n')) return text;
      }
    }
    function map(change) {
      if (!range || range.source.view !== change.view) return;
      if (change.transactions.some((tr) => tr.isUserEvent('input.reload'))) {
        range = null;
        limit.disabled = !limit.checked;
      } else {
        range.from = change.changes.mapPos(range.from, -1);
        range.to = change.changes.mapPos(range.to, 1);
      }
    }
    return { capture, map, get: () => (limit.checked ? (range ?? {}) : null) };
  }

  function results(ui, replace, active, reveal) {
    const marks = highlights();
    let hits = [],
      selected;
    function report(index, repaint) {
      // Reload also moves focus and selection. Only a new hit or a new
      // result set needs to update the controls and their live count.
      if (!repaint && selected === hits[index]) return;
      const old = selected;
      selected = hits[index];
      if (repaint) marks.refresh(hits, selected);
      else {
        if (old && old.source !== selected?.source) marks.draw(old.source);
        if (selected) marks.draw(selected.source, selected);
      }
      ui.report(hits.length, index);
      replace.update(hits, selected);
    }
    function locate(matches) {
      if (matches) hits = matches;
      const target = active();
      const range = target?.view.state.selection.main;
      report(
        hits.findIndex((h) => h.source === target && h.from === range.from && h.to === range.to),
        !!matches
      );
    }
    function jump(direction) {
      if (!hits.length) return;
      report(matchIndex(hits, active(), direction), false);
      reveal(selected.source, selected.from, selected.to, false);
    }
    return { locate, jump };
  }

  function mount(sources, active, reveal) {
    const bar = document.querySelector('#findBar');
    const button = document.querySelector('#find');
    const ui = controls(bar);
    const scope = selectionScope(ui.limit);
    let timer,
      pending = false;
    const cancel = () => clearTimeout(timer);
    const replace = replacementPanel(
      bar,
      (hit) => {
        cancel();
        reveal(hit.source, hit.from, hit.to, false);
        hit.source.view.focus();
      },
      () => found.jump(0)
    );

    const found = results(ui, replace, active, reveal);
    function refresh() {
      pending = false;
      found.locate(bar.hidden ? [] : findMatches(sources(), ui.options(), scope.get()));
    }
    function move(direction) {
      cancel();
      found.jump(direction);
      ui.field.focus({ preventScroll: true });
    }
    function search() {
      cancel();
      refresh();
      if (ui.field === document.activeElement) timer = setTimeout(() => found.jump(0), 150);
      else found.jump(0);
    }
    function toggle() {
      cancel();
      bar.hidden = !bar.hidden;
      button.setAttribute('aria-expanded', String(!bar.hidden));
      ui.limit.checked = false;
      if (bar.hidden) {
        refresh();
        const source = active();
        if (source && !source.row?.hidden) source.view.focus();
        else button.focus();
        return;
      }
      const text = scope.capture(active());
      if (text) ui.field.value = text;
      replace.open(sources().some((source) => !source.view.state.readOnly));
      ui.field.focus();
      ui.field.select();
      refresh();
    }
    ui.bind(search, move, cancel);
    bindToggle(button, bar, toggle);
    function onEdit(change) {
      if (bar.hidden) return;
      if (change.docChanged) {
        cancel();
        scope.map(change);
        replace.invalidate();
      } else {
        if (change.selectionSet || change.focusChanged) queueMicrotask(() => found.locate());
        return;
      }
      // Cell updates and highlights can trigger other listeners. Repaint once
      // after all transactions, outside the active CodeMirror update.
      if (!pending) queueMicrotask(refresh);
      pending = true;
    }
    return { onEdit };
  }

  function bindToggle(button, bar, toggle) {
    button.onclick = toggle;
    bar.querySelector('[data-close]').onclick = toggle;
    document.addEventListener('keydown', (event) => {
      if (
        event.key !== 'Escape' ||
        event.isComposing ||
        bar.hidden ||
        document.querySelector('dialog[open]')
      )
        return;
      event.preventDefault();
      toggle();
    });
  }
  function single(view) {
    const source = { view, index: 0 };
    return mount(
      () => [source],
      () => source,
      revealMatch
    );
  }
  return { extension, mount, single };
})();
