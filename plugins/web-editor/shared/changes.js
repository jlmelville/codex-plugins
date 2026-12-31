const reviewPanel = (() => {
  // Filters affect navigation only. Keep every difference in the merge view
  // and in the comparison that guards saving. Each row is one group.
  function changeEntry(source, chunk) {
    const state = source.view.state;
    const { before, after, b } = review.passage(state, chunk);
    const kind = passageKind(before, after);
    const line = state.doc.lineAt(b).number;
    const location = (source.row ? 'Cell ' + (source.index + 1) + ' · ' : '') + 'L' + line;
    return { source, chunk, kind, location, before, after };
  }

  // Adjacent edits can form a single group. Show its size even when
  // a correction next to a new paragraph makes the whole group a change.
  function passageSize(before, after) {
    const wordsIn = (value) => value.match(/\S+/gu)?.length ?? 0;
    const oldSize = wordsIn(before);
    const newSize = wordsIn(after);
    const longer = Math.max(oldSize, newSize);
    if (longer <= 10) return '';
    return before && after ? ' · Words ' + oldSize + ' → ' + newSize : ' · ' + longer + ' words';
  }

  function changeRow(entry) {
    const { before, after, location } = entry;
    const button = document.createElement('button');
    button.type = 'button';
    const heading = document.createElement('small');
    const text = after || before;
    const label = passageLabels(before, after)[0];
    heading.textContent = label + ' · ' + location + passageSize(before, after);
    button.append(heading);
    function excerpt(value) {
      const s = value.trim().replace(/\s+/g, ' ');
      return s.length > 75 ? s.slice(0, 74) + '…' : s || 'Whitespace';
    }
    const summary = document.createElement('span');
    if (before && after) {
      const old = document.createElement('del');
      old.textContent = excerpt(before);
      summary.append(old, ' → ');
    }
    summary.append(excerpt(text));
    button.append(summary);
    return button;
  }

  function changeFilters(panel, filter) {
    const choices = panel.querySelectorAll('[data-kind]');
    for (const button of choices) button.onclick = () => filter(button.dataset.kind);
    return (entries, kind, disk) => {
      const labels = disk
        ? { all: 'All', added: 'Draft only', changed: 'Different', deleted: 'Disk only' }
        : { all: 'All', added: 'Added', changed: 'Changed', deleted: 'Deleted' };
      choices.forEach((button) => {
        const key = button.dataset.kind;
        const n =
          key === 'all' ? entries.length : entries.filter((entry) => entry.kind === key).length;
        button.textContent = labels[key] + ' ' + n;
        button.setAttribute('aria-pressed', String(key === kind));
      });
    };
  }

  function reviewCursor(entries, active, direction) {
    if (!direction) return entries[0];
    const index = active?.index ?? -1;
    const pos = active?.view.state.selection.main.head ?? -1;
    return direction < 0
      ? (entries.findLast(
          (e) => e.source.index < index || (e.source === active && e.chunk.fromB < pos)
        ) ?? entries.at(-1))
      : (entries.find(
          (e) => e.source.index > index || (e.source === active && e.chunk.fromB > pos)
        ) ?? entries[0]);
  }

  function changeList(panel, active, go) {
    const rows = panel.querySelector('#changeRows');
    let visible = [];
    function locate(scroll = false) {
      if (panel.hidden) return;
      const current = active();
      const pos = current?.view.state.selection.main.head;
      const index = visible.findIndex(
        (e) =>
          e.source === current &&
          (pos === e.chunk.fromB || (e.chunk.fromB < pos && pos < e.chunk.toB))
      );
      const row = rows.children[index];
      const old = rows.querySelector('[aria-current]');
      if (old !== row) {
        old?.removeAttribute('aria-current');
        row?.setAttribute('aria-current', 'location');
      }
      if (scroll) row?.scrollIntoView({ block: 'nearest' });
    }
    function show(items) {
      visible = items;
      const buttons = items.map(changeRow);
      for (const [index, button] of buttons.entries()) button.onclick = () => go(items[index]);
      rows.replaceChildren(...buttons);
      if (!items.length && !panel.hidden) rows.textContent = 'No matching changes';
      locate();
    }
    return { show, locate };
  }

  function mountChanges(sources, active, reveal) {
    const toggle = document.querySelector('#showChanges');
    const panel = document.querySelector('#changeList');
    const previous = document.querySelector('#previous'),
      next = document.querySelector('#next');
    const comparison = document.querySelector('#compare');
    const outline = document.querySelector('#outline');
    const list = changeList(panel, active, go);
    let kind = 'all',
      visible = [],
      baseline;
    const filters = changeFilters(panel, (key) => {
      kind = key;
      refresh();
    });
    function refresh(reset = false) {
      if (reset || baseline !== comparison.value) kind = 'all';
      baseline = comparison.value;
      const all = sources().flatMap((source) =>
        review
          .chunks(source.view.state)
          .map((chunk) => (panel.hidden ? { source, chunk } : changeEntry(source, chunk)))
      );
      visible = kind === 'all' ? all : all.filter((e) => e.kind === kind);
      previous.disabled = next.disabled = !visible.length;
      if (!panel.hidden) {
        filters(all, kind, baseline === 'disk');
        list.show(visible);
      }
      return all;
    }
    function go(entry) {
      if (!entry) return false;
      reveal(entry.source, entry.chunk.fromB);
      list.locate(true);
      return true;
    }
    function jump(direction) {
      return go(reviewCursor(visible, active(), direction));
    }
    function show(open) {
      if (open && outline.getAttribute('aria-expanded') === 'true') outline.click();
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      refresh(true);
      if (open) panel.querySelector('button').focus();
      else list.show([]);
    }
    toggle.onclick = () => show(panel.hidden);
    outline.addEventListener('click', () => {
      if (!panel.hidden) show(false);
    });
    previous.onclick = () => jump(-1);
    next.onclick = () => jump(1);
    document.addEventListener('keydown', (event) => {
      if (
        event.key !== 'F7' ||
        event.isComposing ||
        toggle.closest('[hidden]') ||
        document.querySelector('dialog[open]')
      )
        return;
      event.preventDefault();
      jump(event.shiftKey ? -1 : 1);
    });
    return { refresh, jump, locate: list.locate, close: () => show(false) };
  }

  // Single-document adapters use the same comparison and actions. The notebook
  // keeps cell folding, cross-cell undo and its own file protocol.
  function mountDocumentReview(view, fragment, parts) {
    const button = document.querySelector('#review');
    const bar = document.querySelector('#reviewBar');
    const compact = document.querySelector('#compact');
    const undo = document.querySelector('#undo');
    const source = { view, index: 0 };
    const list = mountChanges(
      () => [source],
      () => source,
      (_, at) => {
        view.dispatch({
          selection: { anchor: at },
          effects: cm.view.EditorView.scrollIntoView(at, { y: 'center' })
        });
        view.focus();
      }
    );
    function decide(chunk, action, text, part) {
      const transaction = review.resolve(view.state, chunk, action, text, part);
      if (transaction) view.dispatch(transaction);
      view.focus();
    }
    function controls(type) {
      return passageControls(view, type, fragment, decide);
    }
    function update(change) {
      if (bar.hidden) return;
      if (change.transactions.length) {
        undo.disabled = change.state.readOnly || !cm.commands.undoDepth(change.state);
        if (review.chunks(change.startState) !== review.chunks(change.state)) count();
        else if (change.selectionSet) list.locate();
      }
      if (change.transactions.length || change.viewportChanged) labelChanges(view, decorate);
    }
    function count(reset = false) {
      const total = list.refresh(reset).length;
      document.querySelector('#remaining').textContent = total ? total + ' left' : 'All reviewed';
    }
    function showReview(enabled, reset = true) {
      bar.hidden = !enabled;
      button.setAttribute('aria-pressed', String(enabled));
      view.dispatch(review.toggle(view.state, enabled, compact.checked, controls));
      if (enabled) count(reset);
      else list.close();
    }
    const decorate = parts?.(view, fragment, decide);
    compact.onchange = () => {
      showReview(true, false);
      if (compact.checked) list.jump(0);
    };
    undo.onclick = () => {
      cm.commands.undo(view);
      view.focus();
    };
    return { update, showReview, jump: list.jump };
  }

  return { mount: mountChanges, document: mountDocumentReview };
})();
