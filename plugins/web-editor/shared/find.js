// The text in EditorState includes folded lines and unsaved edits. Review
// widgets (including deleted text) and the rendered preview are separate.
function findMatches(state) {
  const query = cm.search.getSearchQuery(state);
  const hits = query.valid ? Array.from(query.getCursor(state)) : [];
  function count({ from, to }) {
    if (!query.valid) return '';
    if (!hits.length) return 'No matches';
    const i = hits.findIndex((hit) => hit.from === from && hit.to === to);
    return i < 0
      ? hits.length + (hits.length === 1 ? ' match' : ' matches')
      : i + 1 + ' of ' + hits.length;
  }
  function jump(view, direction) {
    if (!hits.length) return;
    const selection = view.state.selection.main;
    const start = direction === 0 ? selection.from : selection.to;
    const hit =
      direction < 0
        ? (hits.findLast((h) => h.to <= selection.from) ?? hits.at(-1))
        : (hits.find((h) => h.from >= start) ?? hits[0]);
    const selectionMatch = cm.state.EditorSelection.single(hit.from, hit.to);
    // The merge view expects the start of its collapsed block, which may
    // be far outside the viewport. Reveal and scroll in one transaction.
    const block = view.lineBlockAt(hit.from);
    const effects = [cm.view.EditorView.scrollIntoView(selectionMatch.main, { y: 'center' })];
    if (block.widget) effects.push(cm.merge.uncollapseUnchanged.of(block.from));
    view.dispatch({ selection: selectionMatch, effects, userEvent: 'select.search' });
  }
  return { count, jump, empty: !hits.length };
}

const finder = (() => {
  const {
    search,
    getSearchQuery,
    setSearchQuery,
    SearchQuery,
    openSearchPanel,
    closeSearchPanel,
    searchPanelOpen
  } = cm.search;

  function toggle(view) {
    if (searchPanelOpen(view.state)) {
      closeSearchPanel(view);
      view.focus();
    } else {
      openSearchPanel(view);
    }
  }

  function createPanel(view) {
    const dom = document.querySelector('#findTemplate').content.firstElementChild.cloneNode(true);
    const field = dom.querySelector('input'),
      count = dom.querySelector('output');
    const prev = dom.querySelector('[data-prev]'),
      next = dom.querySelector('[data-next]');
    let results, timer;
    function refresh() {
      results = findMatches(view.state);
      prev.disabled = next.disabled = results.empty;
      count.textContent = results.count(view.state.selection.main);
    }
    function move(direction) {
      clearTimeout(timer);
      results.jump(view, direction);
      field.focus();
    }
    field.oninput = () => {
      clearTimeout(timer);
      // Literal search keeps TeX commands such as \theta and \nabla intact.
      const query = new SearchQuery({ search: field.value, literal: true });
      view.dispatch({ effects: setSearchQuery.of(query) });
      // Don't open a succession of unrelated folds while a query is being typed.
      if (!results.empty) timer = setTimeout(() => results.jump(view, 0), 150);
    };
    field.onblur = () => clearTimeout(timer);
    field.onkeydown = (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    };
    prev.onclick = () => move(-1);
    next.onclick = () => move(1);
    dom.querySelector('[data-close]').onclick = () => toggle(view);
    return {
      dom,
      top: true,
      mount() {
        document.querySelector('#find').setAttribute('aria-expanded', 'true');
        field.value = getSearchQuery(view.state).search;
        refresh();
        field.focus();
        field.select();
      },
      update(change) {
        if (change.docChanged || getSearchQuery(change.startState) !== getSearchQuery(change.state))
          refresh();
        else if (change.selectionSet)
          count.textContent = results.count(change.state.selection.main);
      },
      destroy() {
        clearTimeout(timer);
        document.querySelector('#find').setAttribute('aria-expanded', 'false');
      }
    };
  }
  return { toggle, extension: search({ literal: true, createPanel }) };
})();
