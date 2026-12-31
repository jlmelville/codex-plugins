// Stored outputs never enter the Markdown renderer, save path or undo history.
// Build fresh DOM from the helper's table data. No markup parser, arbitrary
// attributes, embedded URLs or notebook styles are needed here.
const tableTags = new Set(
  'table caption thead tbody tfoot tr th td i em b strong small code sub sup span br'.split(' ')
);

function tableNode(data) {
  if (typeof data === 'string') return document.createTextNode(data);
  if (!tableTags.has(data.tag)) throw Error('Unexpected table element.');
  const element = document.createElement(data.tag);
  for (const child of data.children) element.append(tableNode(child));
  if (data.tag === 'th' || data.tag === 'td') {
    if (data.rowspan) element.rowSpan = data.rowspan;
    if (data.colspan) element.colSpan = data.colspan;
    if (data.scope) element.scope = data.scope;
    if (data.tag === 'td' && /^[+−-]?[\d,.]+(?:e[+-]?\d+)?%?$/i.test(element.textContent.trim()))
      element.classList.add('numeric');
  }
  return element;
}

function storedTable(item) {
  const scroller = document.createElement('div');
  scroller.className = 'stored-table';
  const table = tableNode(item.table);
  if (!table.caption)
    table.setAttribute('aria-label', 'Stored table from cell ' + (item.index + 1));
  // Align the column titles with the first data row. Group labels span
  // multiple columns and stay centered above them.
  const first = table.tBodies[0]?.rows[0];
  for (const row of table.tHead?.rows ?? []) {
    if (row.cells.length !== first?.cells.length) continue;
    for (const cell of row.cells) {
      if (first.cells[cell.cellIndex].classList.contains('numeric')) cell.classList.add('numeric');
    }
  }
  scroller.append(table);
  return scroller;
}

// eslint-disable-next-line max-lines-per-function -- Per-tab scope for the nested handlers.
function mountPreview(reveal, call) {
  const button = $('#preview'),
    pane = $('#pane'),
    info = $('#previewInfo');
  const paper = $('#rendered'),
    error = $('#previewError'),
    source = $('main');
  let current = null,
    order = null;
  const positions = new WeakMap();
  const following = mountPanes(() => follow());
  const theme = $('#theme'),
    refresh = $('#refresh');
  theme.onchange = () => {
    pane.style.colorScheme = theme.value === 'auto' ? '' : theme.value;
  };

  // Parse into an inert template. Keep only passive prose and math elements,
  // with no links, URLs, event handlers, styles or author-controlled IDs.
  // Pandoc can put a block's data-pos on a wrapping div instead of
  // the paragraph. Keep that passive container for alignment and word jumps.
  const prose = new Set(
    (
      'div p h1 h2 h3 h4 h5 h6 a strong em del s sup sub br hr code pre blockquote ' +
      'ul ol li dl dt dd table thead tbody tfoot tr th td caption'
    ).split(' ')
  );
  const math = new Set(
    (
      'math semantics annotation mrow mi mn mo ms mtext mspace msqrt mroot ' +
      'mfrac msub msup msubsup munder mover munderover mtable mtr mtd mstyle mphantom mpadded ' +
      'menclose mmultiscripts mprescripts none'
    ).split(' ')
  );
  const mathAttrs = new Set(
    (
      'display encoding mathvariant displaystyle scriptlevel columnalign ' +
      'columnspacing rowspacing stretchy form lspace rspace fence separator accent accentunder ' +
      'largeop movablelimits linethickness notation width height depth'
    ).split(' ')
  );

  function cleanAttributes(node, tag, isMath) {
    for (const attr of [...node.attributes]) {
      if (
        isMath
          ? mathAttrs.has(attr.name)
          : attr.name === 'data-pos' || (tag === 'ol' && attr.name === 'start')
      )
        continue;
      node.removeAttribute(attr.name);
    }
  }
  function markdown(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    for (const node of template.content.querySelectorAll('*')) {
      const tag = node.localName,
        isMath = node.namespaceURI === 'http://www.w3.org/1998/Math/MathML';
      if (tag === 'span') {
        // Keep Pandoc's original token positions without the wrapper spans.
        for (const child of node.childNodes) {
          if (child.nodeType === Node.TEXT_NODE && node.dataset.pos)
            positions.set(child, node.dataset.pos);
        }
        node.replaceWith(...node.childNodes);
        continue;
      }
      if (!(isMath ? math : prose).has(tag)) {
        node.replaceWith(document.createTextNode(tag === 'img' ? node.alt || '' : ''));
        continue;
      }
      cleanAttributes(node, tag, isMath);
    }
    for (const eq of template.content.querySelectorAll('math[display=block]')) {
      eq.closest('p')?.classList.add('equation');
    }
    return template.content;
  }

  function sourceOffset(event, cell, range) {
    const node = range.startContainer;
    const raw = positions.get(node) || event.target.closest('[data-pos]')?.dataset.pos || '';
    const coords = /^(\d+):(\d+)/.exec(raw);
    if (!coords) return;
    const doc = cell.view.state.doc;
    const line = doc.line(Math.min(Number(coords[1]), doc.lines));
    // Pandoc columns count Unicode characters, CodeMirror offsets use UTF-16.
    const column = Array.from(line.text)
      .slice(0, Number(coords[2]) - 1)
      .join('').length;
    const word = range.toString().trim();
    let pos = column + (positions.has(node) ? range.startOffset : 0);
    if (!word || !line.text.startsWith(word, pos)) {
      const found = word ? line.text.indexOf(word) : -1;
      pos =
        found >= 0 && found === line.text.lastIndexOf(word) ? found : Math.min(column, line.length);
    }
    return line.from + pos;
  }
  paper.addEventListener('dblclick', (event) => {
    if (event.button !== 0 || event.target.closest('math,pre')) return;
    const section = event.target.closest('section[data-cell]');
    const cell = section && cells.get(Number(section.dataset.cell) - 1);
    if (!cell || !current?.label) return;
    const selection = getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0),
      node = range.startContainer;
    if (!section.contains(node)) return;
    const offset = sourceOffset(event, cell, range);
    if (offset === undefined) return;
    selection.removeAllRanges();
    const session = current;
    session.jumping = true;
    reveal(cell, offset);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        session.jumping = false;
      })
    );
  });

  const zoom = $('#zoom');
  zoom.onclick = () => zoom.close();
  zoom.onclose = () => zoom.replaceChildren();

  function output(item) {
    if (item.table) return storedTable(item);
    if (!item.png) {
      const details = document.createElement('details');
      const label = document.createElement('summary'),
        text = document.createElement('pre');
      label.textContent = 'Text output · Cell ' + (item.index + 1);
      text.textContent = item.text;
      details.append(label, text);
      return details;
    }
    const figure = document.createElement('figure'),
      plot = document.createElement('button');
    const image = document.createElement('img');
    image.alt = 'Stored plot from cell ' + (item.index + 1);
    image.loading = 'lazy';
    image.width = item.width;
    image.height = item.height;
    image.src = 'data:image/png;base64,' + item.png;
    plot.className = 'plot';
    plot.title = 'Enlarge ' + image.alt.toLowerCase();
    plot.onclick = () => {
      const copy = image.cloneNode();
      copy.loading = 'eager';
      zoom.replaceChildren(copy);
      zoom.showModal();
      zoom.scrollTop = 0;
    };
    plot.append(image);
    figure.append(plot);
    return figure;
  }

  function layout(session) {
    const sections = [];
    for (const cell of cells.values()) {
      const section = session.sections.get(cell) ?? document.createElement('section');
      section.dataset.cell = cell.index + 1;
      session.sections.set(cell, section);
      sections.push(section);
    }
    paper.replaceChildren(...sections);
    if (session.outputs) insertOutputs(session);
  }

  // Keep the Markdown nodes in place, including any text selection. The
  // helper and the draft arrangement both supply outputs in notebook order.
  function insertOutputs(session) {
    const sections = [...paper.children];
    let plots = 0,
      tables = 0,
      next = 0;
    for (const item of orderedOutputs(session.outputs)) {
      if (item.png) plots++;
      if (item.table) tables++;
      while (next < sections.length && Number(sections[next].dataset.cell) <= item.index + 1)
        next++;
      paper.insertBefore(output(item), sections[next] ?? null);
    }
    const counts = ['Live'];
    if (plots) counts.push(plots + (plots === 1 ? ' stored plot' : ' stored plots'));
    if (tables) counts.push(tables + (tables === 1 ? ' table' : ' tables'));
    session.label = counts.join(' · ');
  }

  // A plot above a passage can be taller than the viewport. Images already
  // have intrinsic sizes, so the passage can be restored before the next paint.
  function showOutputs(session, outputs) {
    const edge = pane.getBoundingClientRect().top;
    const anchor =
      pane.scrollTop > 0 &&
      [...paper.children].find((section) => section.getBoundingClientRect().bottom > edge);
    const before = anchor && anchor.getBoundingClientRect().top;
    session.outputs = outputs;
    insertOutputs(session);
    if (anchor) pane.scrollTop += anchor.getBoundingClientRect().top - before;
    else if (!following()) pane.scrollTop = session.previousTop;
    previewReady(pane);
  }

  function orderedOutputs(outputs) {
    if (!order) return outputs;
    const byCell = new Map();
    for (const item of outputs) {
      if (!byCell.has(item.index)) byCell.set(item.index, []);
      byCell.get(item.index).push(item);
    }
    return order.flatMap((row, index) =>
      (byCell.get(row.index) ?? []).map((item) => ({ ...item, index }))
    );
  }

  function arrange(rows) {
    order = rows;
    const session = current;
    if (!session) return;
    session.caret = session.edited = null;
    const kept = new Set(cells.values());
    for (const cell of session.sections.keys()) if (!kept.has(cell)) session.sections.delete(cell);
    for (const cell of session.pending) if (!kept.has(cell)) session.pending.delete(cell);
    for (const cell of kept) if (!session.sections.has(cell)) session.pending.add(cell);
    layout(session);
    info.textContent = session.label;
    if (session.pending.size) schedule(session);
  }

  async function loadOutputs(session) {
    const result = await call('preview_notebook', { revision, sources: [], includeOutputs: true });
    if (session !== current) return;
    let page = result;
    const parts = [];
    while (page.outputPart !== undefined) {
      parts.push(page.outputPart);
      if (!page.more) break;
      page = await call('read_preview_part', { revision: result.revision, part: parts.length });
      if (session !== current) return;
    }
    showOutputs(session, result.outputs ?? JSON.parse(parts.join('')));
  }

  // Keep stored plots out of the Markdown budget. Retry oversized batches
  // from the same source offset, preserving cell order across replies.
  async function renderSources(session, batch) {
    let offset = 0,
      count = 16;
    while (offset < batch.length) {
      const group = batch.slice(offset, offset + count);
      const result = await call('preview_notebook', {
        revision,
        sources: group.map((cell) => cell.view.state.doc.toString()),
        includeOutputs: false
      });
      if (session !== current) return;
      if (result.split && group.length > 1) {
        count = Math.floor(group.length / 2);
        continue;
      }
      if (result.html?.length !== group.length) throw Error('Incomplete Markdown preview.');
      group.forEach((cell, i) => {
        if (!session.pending.has(cell))
          session.sections.get(cell)?.replaceChildren(markdown(result.html[i]));
      });
      offset += group.length;
    }
  }

  async function render(session) {
    if (session !== current || session.busy) return;
    session.busy = true;
    refresh.disabled = true;
    const batch = [...session.pending];
    session.pending.clear();
    try {
      await renderSources(session, batch);
      if (session !== current) return;
      follow(session.edited);
      session.edited = null;
      if (!session.outputs) {
        info.textContent = session.label = 'Loading stored outputs…';
        await loadOutputs(session);
        if (session !== current) return;
      }
      info.textContent = session.label;
      error.hidden = true;
    } catch (err) {
      if (session !== current) return;
      for (const cell of batch.filter((c) => session.sections.has(c))) session.pending.add(cell);
      info.textContent = 'Preview paused';
      error.textContent = err.message + ' Use Refresh to retry.';
      error.hidden = false;
    } finally {
      session.busy = false;
      if (session === current) {
        refresh.disabled = false;
        if (session.pending.size && error.hidden) schedule(session);
      }
    }
  }

  function schedule(session) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => render(session), 260);
  }
  function changed(cell) {
    if (!current) return;
    current.pending.add(cell);
    current.edited = cell;
    schedule(current);
  }

  function visibleCell(focus) {
    let cell;
    for (const candidate of cells.values()) {
      if (candidate.row.hidden) continue;
      cell = candidate;
      if (cell.row.getBoundingClientRect().bottom >= focus) break;
    }
    return cell;
  }
  function alignedBlock(session, cell, y) {
    const view = cell.view,
      doc = view.state.doc;
    const origin = view.documentTop;
    const section = session.sections.get(cell);
    let target = section,
      lineTop = origin;
    for (const node of section.children) {
      const line = parseInt(node.dataset.pos, 10);
      if (!(line > 0 && line <= doc.lines)) continue;
      const start = origin + view.lineBlockAt(doc.line(line).from).top;
      if (start > y + 2) break;
      lineTop = start;
      target = node;
    }
    return { target, lineTop };
  }
  // A long Markdown cell can contain many equations. Use Pandoc's block source
  // positions to follow the visible passage, preserving independent preview scroll.
  function focusPoint(view, followCaret, top, focus) {
    const caret = followCaret ? view.coordsAtPos(view.state.selection.main.head) : null;
    const y =
      caret && caret.top >= top && caret.top < top + source.clientHeight ? caret.top : focus;
    return { caret, y };
  }
  function align(session, cell) {
    if (!cell && source.scrollTop <= 0) {
      pane.scrollTop = 0;
      return;
    }
    const top = source.getBoundingClientRect().top,
      focus = top + source.clientHeight * 0.28;
    cell ??= visibleCell(focus);
    if (!cell) return;
    const view = cell.view;
    const { caret, y } = focusPoint(view, session.caret, top, focus);
    const { target, lineTop } = alignedBlock(session, cell, y);
    const box = target.getBoundingClientRect();
    const edge = pane.getBoundingClientRect().top;
    const desired = Math.min(pane.clientHeight * 0.35, Math.max(0, lineTop - top));
    const delta = box.top - edge - desired;
    if (
      caret &&
      Math.abs(delta) < pane.clientHeight * 0.18 &&
      box.top >= edge &&
      box.bottom <= edge + pane.clientHeight
    )
      return;
    pane.scrollTop += delta;
  }

  function follow(cell) {
    const session = current;
    if (!following() || !session?.label || session.jumping) return;
    if (cell) session.caret = cell;
    if (session.frame) return;
    session.frame = requestAnimationFrame(() => {
      session.frame = 0;
      if (following() && session === current && !session.jumping) align(session, session.caret);
      session.caret = null;
    });
  }
  source.addEventListener('scroll', () => follow());
  function startPreview() {
    clearTimeout(current?.timer);
    error.hidden = true;
    info.textContent = 'Rendering…';
    current = {
      label: info.textContent,
      sections: new Map(),
      pending: new Set(cells.values()),
      // Refresh rebuilds the preview. Restore the previous view after the
      // plots arrive unless the reader already scrolled the new Markdown.
      previousTop: !following() && current ? pane.scrollTop : 0
    };
    layout(current);
    render(current);
  }
  refresh.onclick = startPreview;
  button.onclick = () => {
    const show = pane.hidden;
    pane.hidden = info.hidden = refresh.hidden = theme.hidden = !show;
    document.body.classList.toggle('split', show);
    button.setAttribute('aria-pressed', String(show));
    button.querySelector('span').textContent = show ? 'Hide preview' : 'Preview';
    if (!show) {
      clearTimeout(current.timer);
      current = null;
      paper.replaceChildren();
      button.disabled = !!transferring;
      return;
    }
    startPreview();
  };
  function reloaded() {
    order = null;
    if (!current) return;
    startPreview();
  }
  return { changed, follow, reloaded, arrange };
}
