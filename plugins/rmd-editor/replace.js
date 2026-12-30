// Group by source before dispatch. Only notebook history needs the shared
// identity to join several CodeMirror transactions into a single undo.
const replacementGroup = cm.state.StateEffect.define();

function applyReplacements(hits, insert, focus) {
  const edits = new Map();
  for (const { source, from, to } of hits) {
    if (source.view.state.readOnly) return;
    if (!edits.has(source)) edits.set(source, []);
    edits.get(source).push({ from, to, insert });
  }
  const effects = edits.size > 1 ? replacementGroup.of(Array.from(edits.keys())) : [];
  for (const [source, changes] of edits) {
    source.view.dispatch({
      changes,
      effects,
      annotations: cm.commands.isolateHistory.of('full'),
      userEvent: 'input.replace'
    });
  }
  const { source, from } = hits[0];
  focus({ source, from, to: from + insert.length });
}

function replacementRow(hit, insert, excluded, report) {
  const { source, from, to } = hit;
  const doc = source.view.state.doc;
  const line = doc.lineAt(from);
  const label = document.createElement('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = !excluded.has(hit);
  checkbox.onchange = () => {
    if (checkbox.checked) excluded.delete(hit);
    else excluded.add(hit);
    report();
  };
  const location = document.createElement('small');
  location.textContent =
    (source.row ? 'Cell ' + (source.index + 1) + ' · ' : '') + 'Line ' + line.number;
  const snippet = document.createElement('code');
  const before = document.createElement('del'),
    after = document.createElement('ins');
  before.textContent = doc.sliceString(from, to);
  after.textContent = insert;
  snippet.append(
    from - line.from > 48 ? '…' : '',
    doc.sliceString(Math.max(line.from, from - 48), from),
    before,
    after,
    doc.sliceString(to, Math.min(line.to, to + 48)),
    line.to - to > 48 ? '…' : ''
  );
  label.append(checkbox, location, snippet);
  return label;
}

// The preview is the exact set to apply. Page the DOM for common terms and
// use text nodes even for HTML source. Never parse the proposed replacement.
function previewReplacements(dialog, hits, insert, skipped, focus) {
  const list = dialog.querySelector('#proposals');
  const count = dialog.querySelector('output');
  const apply = dialog.querySelector('[data-apply]');
  const prev = dialog.querySelector('[data-earlier]'),
    next = dialog.querySelector('[data-later]');
  const excluded = new Set();
  let start = 0;
  const size = 40;
  function report() {
    const n = hits.length - excluded.size;
    apply.disabled = !n;
    apply.textContent = (insert ? 'Replace ' : 'Delete ') + n + (n === 1 ? ' match' : ' matches');
  }
  function show() {
    const end = Math.min(hits.length, start + size);
    const rows = hits.slice(start, end).map((hit) => replacementRow(hit, insert, excluded, report));
    list.replaceChildren(...rows);
    list.scrollTop = 0;
    count.textContent =
      start +
      1 +
      '–' +
      end +
      ' of ' +
      hits.length +
      (skipped ? ' · ' + skipped + ' read-only skipped' : '');
    prev.hidden = next.hidden = hits.length <= size;
    prev.disabled = start === 0;
    next.disabled = end === hits.length;
    report();
  }
  prev.onclick = () => {
    start -= size;
    show();
  };
  next.onclick = () => {
    start += size;
    show();
  };
  dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  apply.onclick = () => {
    const chosen = hits.filter((hit) => !excluded.has(hit));
    dialog.close();
    if (chosen.length) applyReplacements(chosen, insert, focus);
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    list.replaceChildren();
    prev.onclick = next.onclick = apply.onclick = null;
  };
  show();
  dialog.showModal();
}

function replacementPanel(bar, focus, selectFirst) {
  const toggle = bar.querySelector('#showReplace');
  const row = bar.querySelector('#replaceBar');
  const field = row.querySelector('input');
  const one = row.querySelector('#replaceOne');
  const all = row.querySelector('#replaceAll');
  const dialog = document.querySelector('#replacePreview');
  let hits = [],
    selected;
  const editable = (hit) => !hit.source.view.state.readOnly;
  const different = (hit) => hit.source.view.state.sliceDoc(hit.from, hit.to) !== field.value;
  function report() {
    one.textContent = field.value ? 'Replace' : 'Delete';
    one.disabled = !selected || !editable(selected) || !different(selected);
    all.disabled = !hits.some((hit) => editable(hit) && different(hit));
  }
  function show(enabled) {
    row.hidden = !enabled;
    toggle.setAttribute('aria-expanded', String(enabled));
  }
  toggle.onclick = () => {
    show(row.hidden);
    if (!row.hidden) {
      if (!selected) selectFirst();
      field.focus();
    }
  };
  field.oninput = report;
  one.onclick = () => applyReplacements([selected], field.value, focus);
  all.onclick = () => {
    const changes = hits.filter((hit) => editable(hit) && different(hit));
    const skipped = hits.filter((hit) => !editable(hit)).length;
    previewReplacements(dialog, changes, field.value, skipped, focus);
  };
  return {
    open(canEdit) {
      toggle.hidden = !canEdit;
      show(false);
    },
    update(matches, hit) {
      hits = matches;
      selected = hit;
      report();
    },
    invalidate() {
      if (dialog.open) dialog.close();
    }
  };
}
