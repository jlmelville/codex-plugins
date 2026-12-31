// Read the source at click time. Folded lines and pending outline updates
// must not change what is quoted. A trailing newline belongs to the last
// selected line, even when the cursor is at the start of the next one.
function showPassage({ doc, selection }, entries, name, draft, cell) {
  const { from, to, empty } = selection.main;
  const first = doc.lineAt(from);
  const last = doc.lineAt(empty ? from : to - 1);
  const range =
    first.number === last.number ? 'L' + first.number : 'L' + first.number + '–' + last.number;
  const parts = [name];
  if (cell) {
    parts.push('Cell ' + (cell.index + 1));
    if (cell.id) parts.push('id=' + cell.id);
  }
  parts.push(range);
  const place = entries.findLast(
    (item) =>
      !item.searchOnly &&
      item.kind !== '¶' &&
      item.start <= from &&
      (item.end === undefined || item.end >= from)
  );
  if (place) parts.push(place.kind === 'R' ? 'R chunk ' + place.title : place.title);
  if (draft) parts.push('Unsaved draft');
  copyPassage(parts.join(' · ') + '\n\n' + (empty ? first.text : doc.sliceString(from, to)));
}

function copyPassage(text, title = 'Copy passage reference') {
  const dialog = document.querySelector('#passage');
  dialog.querySelector('#passageTitle').textContent = title;
  const field = dialog.querySelector('textarea');
  field.value = text;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclose = () => (field.value = '');
  dialog.showModal();
  field.focus();
  field.select();
}

function headingLocation(source, node) {
  const heading = /^(ATX|Setext)Heading(\d)$/.exec(node.name);
  if (!heading) return null;
  const start = heading[1] === 'ATX' ? node.firstChild.to : node.from;
  const end =
    node.lastChild.name === 'HeaderMark' && node.lastChild.from >= start
      ? node.lastChild.from
      : node.to;
  const raw = source.slice(start, end);
  const title =
    raw
      .trim()
      .replace(/\s*\{[#.][^{}]*\}$/, '')
      .trim() || 'Untitled';
  return { title, level: Number(heading[2]), at: start + raw.length - raw.trimStart().length };
}

function outlineRow(item, index) {
  const row = document.createElement('div');
  row.id = 'destination-' + index;
  row.setAttribute('role', 'option');
  const kind = document.createElement('span');
  kind.textContent = item.kind;
  const text = document.createElement('div');
  text.textContent = item.title;
  if (item.parent) {
    const parent = document.createElement('small');
    parent.textContent = item.parent;
    text.append(parent);
  }
  const number = document.createElement('small');
  number.textContent = item.reference;
  row.append(kind, text, number);
  return row;
}

// Nonbreaking hyphens in typeset titles should match a typed hyphen.
function outlineKey(text) {
  return text.toLowerCase().replace(/[‐‑]/g, '-');
}

// Show the first edit promptly, combining changes from a multi-cell reload.
// During continued typing, rebuild once the writer pauses or uses the panel.
function outlineUpdates(refresh) {
  const pending = new Map();
  let timer;
  function flush() {
    if (!pending.size) return;
    pending.clear();
    return refresh();
  }
  function reset() {
    clearTimeout(timer);
    timer = undefined;
    pending.clear();
  }
  function changed(change, cell) {
    const prior = pending.get(cell);
    pending.set(cell, prior ? prior.composeDesc(change.changes) : change.changes.desc);
    if (!timer) queueMicrotask(flush);
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      flush();
    }, 150);
  }
  // A click can beat the pending refresh. Follow the same occurrence through
  // insertions above it, even when several rows have the same title.
  function resolve(index, matches) {
    if (!pending.size) return index;
    const target = matches[index];
    const edits = pending.get(target.cell);
    const start = edits ? edits.mapPos(target.start, 1, cm.state.MapMode.TrackAfter) : target.start;
    return flush().findIndex(
      (item) => item.cell === target.cell && item.start === start && item.kind === target.kind
    );
  }
  return { changed, flush, pending, reset, resolve };
}

function sameOutlineRow(a, b) {
  return (
    a.kind === b.kind && a.title === b.title && a.parent === b.parent && a.reference === b.reference
  );
}

function outlinePicker(choose, read, current) {
  const field = document.querySelector('#filterOutline');
  const list = document.querySelector('#destinations'),
    count = document.querySelector('#outlineCount');
  let entries, overview, active;
  let matches = [];
  const updates = outlineUpdates(refresh);
  function jump(index) {
    if (!matches[index]) return;
    index = updates.resolve(index, matches);
    if (index < 0) return;
    updates.reset();
    mark(index);
    choose(matches[index]);
  }
  function mark(index) {
    const next = Math.max(0, Math.min(index, matches.length - 1));
    if (active === next && list.children[active]?.hasAttribute('aria-selected')) return;
    list.children[active]?.removeAttribute('aria-selected');
    active = next;
    const row = list.children[active];
    if (!row) return field.removeAttribute('aria-activedescendant');
    field.setAttribute('aria-activedescendant', row.id);
    row.setAttribute('aria-selected', 'true');
    row.scrollIntoView({ block: 'nearest' });
  }
  function filter(reset) {
    const q = outlineKey(field.value.trim());
    const items = q ? entries : overview;
    const old = matches;
    matches = items.filter((item) => outlineKey(item.title).includes(q) || item.number === q);
    count.textContent = matches.length ? matches.length + ' of ' + items.length : 'No matches';
    if (old.length !== matches.length || matches.some((item, i) => !sameOutlineRow(item, old[i])))
      list.replaceChildren(...matches.map(outlineRow));
    mark(reset ? 0 : matches.findLastIndex(current));
  }
  field.onfocus = updates.flush;
  field.oninput = () => {
    updates.flush();
    filter(true);
  };
  field.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter') jump(active);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      updates.flush();
      mark(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else return;
    event.preventDefault();
  };
  list.onclick = (event) => {
    const row = event.target.closest('[role=option]');
    if (row) jump(Array.from(list.children).indexOf(row));
  };
  function refresh() {
    entries = read();
    overview = entries.filter((item) => !item.searchOnly);
    if (!overview.length) overview = entries;
    filter(false);
    return matches;
  }
  function locate() {
    if (updates.pending.size) return;
    const index = matches.findLastIndex(current);
    if (index !== active && index >= 0) mark(index);
  }
  return { refresh, locate, changed: updates.changed, reset: updates.reset };
}

function mountOutlinePanel(back, picker, focusSource) {
  const button = document.querySelector('#outline'),
    panel = document.querySelector('#locations'),
    field = document.querySelector('#filterOutline');
  button.onclick = () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) {
      picker.reset();
      focusSource(button);
      return;
    }
    field.value = '';
    picker.refresh();
    field.focus();
  };
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.stopPropagation();
    event.preventDefault();
    button.click();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'F8' || event.isComposing || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    (event.shiftKey ? back : button).click();
  });
  return panel;
}
