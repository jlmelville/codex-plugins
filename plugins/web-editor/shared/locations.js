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
  const dialog = document.querySelector('#passage');
  const field = dialog.querySelector('textarea');
  field.value = parts.join(' · ') + '\n\n' + (empty ? first.text : doc.sliceString(from, to));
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

function outlinePicker(choose) {
  const field = document.querySelector('#filterOutline');
  const list = document.querySelector('#destinations'),
    count = document.querySelector('#outlineCount');
  let entries, overview, matches, active, current;
  function jump(index) {
    if (!matches[index]) return;
    mark(index);
    choose(matches[index]);
  }
  function mark(index) {
    list.children[active]?.removeAttribute('aria-selected');
    active = Math.max(0, Math.min(index, matches.length - 1));
    const row = list.children[active];
    if (!row) return field.removeAttribute('aria-activedescendant');
    field.setAttribute('aria-activedescendant', row.id);
    row.setAttribute('aria-selected', 'true');
    row.scrollIntoView({ block: 'nearest' });
  }
  function filter(reset) {
    const q = outlineKey(field.value.trim());
    const items = q ? entries : overview;
    matches = items.filter((item) => outlineKey(item.title).includes(q) || item.number === q);
    count.textContent = matches.length ? matches.length + ' of ' + items.length : 'No matches';
    list.replaceChildren(...matches.map(outlineRow));
    mark(reset ? 0 : matches.findLastIndex(current));
  }
  field.oninput = () => filter(true);
  field.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter') jump(active);
    else if (event.key === 'ArrowDown') mark(active + 1);
    else if (event.key === 'ArrowUp') mark(active - 1);
    else return;
    event.preventDefault();
  };
  list.onclick = (event) => {
    const row = event.target.closest('[role=option]');
    if (row) jump(Array.from(list.children).indexOf(row));
  };
  function update(items, isCurrent) {
    entries = items;
    overview = items.filter((item) => !item.searchOnly);
    if (!overview.length) overview = entries;
    current = isCurrent;
    filter(false);
  }
  function locate() {
    const index = matches.findLastIndex(current);
    if (index !== active && index >= 0) mark(index);
  }
  return { update, locate };
}

function mountOutlinePanel(back, refresh, focusSource) {
  const button = document.querySelector('#outline'),
    panel = document.querySelector('#locations'),
    field = document.querySelector('#filterOutline');
  button.onclick = () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) {
      focusSource(button);
      return;
    }
    field.value = '';
    refresh();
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
