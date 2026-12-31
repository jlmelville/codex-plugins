// Use the same word ranges as the highlights. A single added or deleted
// passage can also contain several paragraphs. Keep each blank separator
// attached to its paragraph, including at the beginning or end of a file.
function passageParts({ a, b, before, after }) {
  const parts = [];
  function take(left, right) {
    const endA = a + left.length;
    const endB = b + right.length;
    parts.push({ a, b, endA, endB, before: left, after: right });
    a = endA;
    b = endB;
  }
  // A correction at the end of a line can run into the next addition.
  if (before && after) {
    const i = before.indexOf('\n');
    const j = after.indexOf('\n');
    if (i === -1 && j > 0) {
      take(before, after.slice(0, j));
      before = '';
      after = after.slice(j);
    } else if (j === -1 && i > 0) {
      take(before.slice(0, i), after);
      after = '';
      before = before.slice(i);
    } else {
      take(before, after);
      return parts;
    }
  }
  const text = before || after;
  for (const body of paragraphs(text)) take(before ? body : '', after ? body : '');
  return parts;
}

// The diff can match a period in the first version to the last period
// of a new paragraph. Splitting there would move the shared suffix to a
// different sentence. Keep partial-line edits together in ambiguous cases.
function splitRange(original, draft, range) {
  const { a, b, endA, endB, before, after } = range;
  const text = before || after;
  const endsLine = original.lineAt(endA).to === endA && draft.lineAt(endB).to === endB;
  if ((before && after) || text.startsWith('\n')) return endsLine ? passageParts(range) : [range];
  const startsLine = original.lineAt(a).from === a && draft.lineAt(b).from === b;
  return startsLine && (text.endsWith('\n') || endsLine) ? passageParts(range) : [range];
}

function* paragraphs(text) {
  const endOfText = text.trimEnd().length;
  let start = 0;
  // Skip blank lines between matching fence or display markers in this edit.
  let fence = '';
  for (const match of text.matchAll(/^[ \t]*(\$\$|~~~+|\x60{3,})|(\n(?:[ \t]*\n)+)/gm)) {
    if (match[1]) {
      const marker = match[1][0];
      if (!fence || fence === marker) fence = fence ? '' : marker;
    } else if (!fence) {
      const end = match.index + (text.startsWith('\n') ? 0 : match[0].length);
      const body = text.slice(start, end);
      if (!body.trim() || end >= endOfText) continue;
      yield body;
      start = end;
    }
  }
  yield text.slice(start);
}

function reviewSegments(state, chunk) {
  const original = state.field(review.baseline);
  if (chunk.changes.length === 1)
    return splitRange(original, state.doc, review.passage(state, chunk));
  return chunk.changes.flatMap((change) => {
    const a = chunk.fromA + change.fromA;
    const b = chunk.fromB + change.fromB;
    const endA = chunk.fromA + change.toA;
    const endB = chunk.fromB + change.toB;
    const before = original.sliceString(a, endA);
    const after = state.sliceDoc(b, endB);
    return splitRange(original, state.doc, { a, b, endA, endB, before, after });
  });
}

function partRow(part, index, choose) {
  const { before, after } = part;
  const [kind, keep, restore] = passageLabels(before, after);
  const item = document.createElement('section');
  const title = document.createElement('small');
  title.textContent = index + 1 + ' · ' + kind;
  item.append(title);
  for (const [action, label] of [
    ['keep', keep],
    ['rewrite', 'Rewrite'],
    ['restore', restore]
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => choose(action, part);
    item.append(button);
  }
  for (const [tag, value] of [
    ['del', before],
    ['ins', after]
  ]) {
    if (!value) continue;
    const text = document.createElement(tag);
    text.textContent = value;
    item.append(text);
  }
  return item;
}

function reviewParts(view, fragment, decide) {
  const mounted = new WeakMap();
  return (chunk, row) => {
    if (mounted.get(row) === chunk) return;
    mounted.set(row, chunk);
    row.querySelector('.reviewParts')?.remove();
    const parts = reviewSegments(view.state, chunk);
    if (parts.length < 2) return;
    const group = document.createElement('span');
    group.className = 'reviewParts';
    const button = document.createElement('button');
    button.type = 'button';
    const label = 'Review ' + parts.length + ' parts';
    button.textContent = label;
    button.setAttribute('aria-expanded', 'false');
    const list = document.createElement('div');
    list.className = 'partList';
    list.hidden = true;
    function choose(action, part) {
      if (view.state.readOnly || document.querySelector('dialog[open]')) return;
      if (!review.chunks(view.state).includes(chunk)) return;
      if (action === 'rewrite') editPassage(view, chunk, fragment, decide, undefined, part);
      else decide(chunk, action, undefined, part);
    }
    button.onclick = () => {
      if (!list.childElementCount) list.append(...parts.map((part, i) => partRow(part, i, choose)));
      list.hidden = !list.hidden;
      button.textContent = list.hidden ? label : 'Hide parts';
      button.setAttribute('aria-expanded', String(!list.hidden));
      view.requestMeasure();
      if (!list.hidden) group.parentElement.scrollIntoView({ block: 'nearest' });
    };
    group.append(button, list);
    row.append(group);
  };
}
