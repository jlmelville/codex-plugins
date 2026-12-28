// Only Markdown strings are rendered. Stored plots are fetched once per opening
// and never go back through the Markdown renderer, save path or undo history.
const preview = (() => {
  const button = $('#preview'), pane = $('#pane'), info = $('#previewInfo');
  const paper = $('#rendered'), error = $('#previewError'), source = $('main');
  let current = null;
  const positions = new WeakMap();
  const theme = $('#theme'), refresh = $('#refresh');
  theme.onchange = () => { pane.style.colorScheme = theme.value === 'auto' ? '' : theme.value; };

  // Parse into an inert template. Keep only passive prose and math elements,
  // with no links, URLs, event handlers, styles or author-controlled IDs.
  const prose = new Set(('p h1 h2 h3 h4 h5 h6 a strong em del s sup sub br hr code pre blockquote ' +
    'ul ol li dl dt dd table thead tbody tfoot tr th td caption').split(' '));
  const math = new Set(('math semantics annotation mrow mi mn mo ms mtext mspace msqrt mroot ' +
    'mfrac msub msup msubsup munder mover munderover mtable mtr mtd mstyle mphantom mpadded ' +
    'menclose mmultiscripts mprescripts none').split(' '));
  const mathAttrs = new Set(('display encoding mathvariant displaystyle scriptlevel columnalign ' +
    'columnspacing rowspacing stretchy form lspace rspace fence separator accent accentunder ' +
    'largeop movablelimits linethickness notation width height depth').split(' '));

  function markdown(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    for (const node of template.content.querySelectorAll('*')) {
      const tag = node.localName, isMath = node.namespaceURI === 'http://www.w3.org/1998/Math/MathML';
      if (tag === 'span') {
        // Keep Pandoc's original token positions without the wrapper spans.
        for (const child of node.childNodes) {
          if (child.nodeType === Node.TEXT_NODE && node.dataset.pos) positions.set(child, node.dataset.pos);
        }
        node.replaceWith(...node.childNodes);
        continue;
      }
      if (!(isMath ? math : prose).has(tag)) {
        node.replaceWith(document.createTextNode(tag === 'img' ? node.alt || '' : ''));
        continue;
      }
      for (const attr of [...node.attributes]) {
        if (isMath ? mathAttrs.has(attr.name) : attr.name === 'data-pos' ||
            (tag === 'ol' && attr.name === 'start')) continue;
        node.removeAttribute(attr.name);
      }
    }
    for (const eq of template.content.querySelectorAll('math[display=block]')) {
      eq.closest('p')?.classList.add('equation');
    }
    return template.content;
  }

  paper.addEventListener('dblclick', event => {
    if (event.button !== 0 || event.target.closest('math,pre')) return;
    const section = event.target.closest('section[data-cell]');
    const cell = section && cells.get(Number(section.dataset.cell) - 1);
    if (!cell || !current?.label) return;
    const selection = getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0), node = range.startContainer;
    if (!section.contains(node)) return;
    const raw = positions.get(node) || event.target.closest('[data-pos]')?.dataset.pos || '';
    const coords = /^(\d+):(\d+)/.exec(raw);
    if (!coords) return;
    const doc = cell.view.state.doc;
    const line = doc.line(Math.min(Number(coords[1]), doc.lines));
    // Pandoc columns count Unicode characters, CodeMirror offsets use UTF-16.
    const column = Array.from(line.text).slice(0, Number(coords[2]) - 1).join('').length;
    const word = range.toString().trim();
    let pos = column + (positions.has(node) ? range.startOffset : 0);
    if (!word || !line.text.startsWith(word, pos)) {
      const found = word ? line.text.indexOf(word) : -1;
      pos = found >= 0 && found === line.text.lastIndexOf(word) ? found : Math.min(column, line.length);
    }
    selection.removeAllRanges();
    const session = current;
    session.jumping = true;
    reveal(cell, line.from + pos);
    requestAnimationFrame(() => requestAnimationFrame(() => { session.jumping = false; }));
  });

  const zoom = $('#zoom');
  zoom.onclick = () => zoom.close();
  zoom.onclose = () => zoom.replaceChildren();

  function output(item) {
    if (!item.png) {
      const details = document.createElement('details');
      const label = document.createElement('summary'), text = document.createElement('pre');
      label.textContent = 'Text output · Cell ' + (item.index + 1);
      text.textContent = item.text;
      details.append(label, text);
      return details;
    }
    const figure = document.createElement('figure'), plot = document.createElement('button');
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

  function layout(session, outputs) {
    const rows = new Map();
    for (const cell of cells.values()) {
      const section = document.createElement('section');
      section.dataset.cell = cell.index + 1;
      session.sections.set(cell, section);
      rows.set(cell.index, [section]);
    }
    let plots = 0;
    for (const item of outputs) {
      if (item.png) plots++;
      if (!rows.has(item.index)) rows.set(item.index, []);
      rows.get(item.index).push(output(item));
    }
    const ordered = [...rows.keys()].sort((a, b) => a - b);
    paper.replaceChildren(...ordered.flatMap(index => rows.get(index)));
    session.label = 'Live' + (plots ? ' · ' + plots + (plots === 1 ? ' stored plot' : ' stored plots') : '');
  }

  async function render(session) {
    if (session !== current || session.busy) return;
    session.busy = true;
    refresh.disabled = true;
    const initial = !session.label;
    const batch = [...session.pending];
    session.pending.clear();
    const sources = batch.map(c => c.view.state.doc.toString());
    try {
      const result = await call('preview_notebook', {revision, sources, includeOutputs: initial});
      if (session !== current) return;
      if (initial) {
        let page = result;
        const parts = [];
        while (page.outputPart !== undefined) {
          parts.push(page.outputPart);
          if (!page.more) break;
          info.textContent = 'Loading stored plots…';
          page = await call('read_preview_part', {revision: result.revision, part: parts.length});
          if (session !== current) return;
        }
        layout(session, result.outputs ?? JSON.parse(parts.join('')));
      }
      batch.forEach((cell, i) => {
        if (!session.pending.has(cell)) session.sections.get(cell).replaceChildren(markdown(result.html[i]));
      });
      info.textContent = session.label;
      error.hidden = true;
      follow(session.edited);
      session.edited = null;
    } catch (err) {
      if (session !== current) return;
      for (const c of batch) session.pending.add(c);
      info.textContent = 'Preview paused';
      error.textContent = err.message + ' Use Refresh to retry.';
      error.hidden = false;
    } finally {
      session.busy = false;
      if (session === current) refresh.disabled = false;
      if (session === current && session.pending.size && error.hidden) schedule(session);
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

  // A long Markdown cell can contain many equations. Use Pandoc's block source
  // positions to follow the visible passage, preserving independent preview scroll.
  function align(session, cell) {
    if (!cell && source.scrollTop <= 0) { pane.scrollTop = 0; return; }
    const top = source.getBoundingClientRect().top, focus = top + source.clientHeight * .28;
    if (!cell) {
      for (const candidate of cells.values()) {
        if (candidate.row.hidden) continue;
        cell = candidate;
        if (cell.row.getBoundingClientRect().bottom >= focus) break;
      }
    }
    if (!cell) return;
    const view = cell.view, doc = view.state.doc;
    const origin = view.documentTop;
    const caret = session.caret ? view.coordsAtPos(view.state.selection.main.head) : null;
    const y = caret && caret.top >= top && caret.top < top + source.clientHeight ? caret.top : focus;
    const section = session.sections.get(cell);
    let target = section, lineTop = origin;
    for (const node of section.children) {
      const line = parseInt(node.dataset.pos, 10);
      if (!(line > 0 && line <= doc.lines)) continue;
      const start = origin + view.lineBlockAt(doc.line(line).from).top;
      if (start > y + 2) break;
      lineTop = start;
      target = node;
    }
    const box = target.getBoundingClientRect();
    const edge = pane.getBoundingClientRect().top;
    const desired = Math.min(pane.clientHeight * .35, Math.max(0, lineTop - top));
    const delta = box.top - edge - desired;
    if (caret && Math.abs(delta) < pane.clientHeight * .18 &&
        box.top >= edge && box.bottom <= edge + pane.clientHeight) return;
    pane.scrollTop += delta;
  }

  function follow(cell) {
    const session = current;
    if (!session?.label || session.jumping) return;
    if (cell) session.caret = cell;
    if (session.frame) return;
    session.frame = requestAnimationFrame(() => {
      session.frame = 0;
      if (session === current && !session.jumping) align(session, session.caret);
      session.caret = null;
    });
  }
  source.addEventListener('scroll', () => follow());
  function start() {
    clearTimeout(current?.timer);
    error.hidden = true;
    info.textContent = 'Rendering…';
    current = {sections: new Map(), pending: new Set(cells.values())};
    render(current);
  }
  refresh.onclick = start;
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
      button.disabled = saving;
      return;
    }
    start();
  };
  return {changed, follow};
})();
