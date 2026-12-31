const { project } = require('./projection.cjs');
const { resources } = require('./resources.cjs');
const { navigation } = require('./navigation.cjs');
const { mountPanes, previewReady } = require('./core.cjs');

const frameShell = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
</head><body></body></html>`;

function resize(frame, viewport, width) {
  const available = viewport.clientWidth;
  if (!available) return;
  const target = Number(width.value) || available;
  const scale = Math.min(1, available / target);
  frame.style.width = target + 'px';
  frame.style.height = Math.ceil(viewport.clientHeight / scale) + 'px';
  frame.style.transform = 'scale(' + scale + ')';
  frame.style.left = Math.max(0, (available - target) / 2) + 'px';
}
function display(page, doc) {
  const top = page.scrollingElement.scrollTop;
  for (const attr of [...page.documentElement.attributes])
    page.documentElement.removeAttribute(attr.name);
  for (const attr of doc.documentElement.attributes)
    page.documentElement.setAttribute(attr.name, attr.value);
  page.head.querySelectorAll('style').forEach((el) => el.remove());
  page.head.append(...doc.head.querySelectorAll('style'));
  page.body.replaceWith(doc.body);
  page.scrollingElement.scrollTop = top;
}

function bindControls(pane, button, frame, onResize, onToggle) {
  const viewport = pane.querySelector('#viewport');
  const width = pane.querySelector('#width');
  function size() {
    resize(frame, viewport, width);
    if (!pane.hidden) onResize();
  }
  function toggle() {
    pane.hidden = !pane.hidden;
    button.setAttribute('aria-pressed', String(!pane.hidden));
    button.querySelector('span').textContent = pane.hidden ? 'Preview' : 'Hide preview';
    size();
    onToggle();
  }

  button.onclick = toggle;
  button.disabled = false;
  width.onchange = size;
  new ResizeObserver(size).observe(viewport);
}

function showMissing(details, missing) {
  details.hidden = !missing.size;
  details.querySelector('summary').textContent =
    missing.size + (missing.size === 1 ? ' missing asset' : ' missing assets');
  const list = details.querySelector('ul');
  list.replaceChildren();
  for (const label of missing) {
    const row = document.createElement('li');
    row.textContent = label;
    list.append(row);
  }
}

function mountPreview(editor, host) {
  const pane = document.querySelector('#pane'),
    button = document.querySelector('#preview');
  const frame = pane.querySelector('iframe');
  const progress = pane.querySelector('#progress');
  const details = pane.querySelector('#missingAssets');
  let loader = resources(host);
  let gen = 0,
    timer,
    page,
    nav;
  const following = mountPanes(() => nav?.schedule());
  function message(text, warn = false) {
    progress.textContent = text;
    progress.classList.toggle('warn', warn);
  }
  async function paint(id) {
    const state = editor.state;
    try {
      const projection = project(state);
      const missing = await loader.hydrate(projection);
      if (id !== gen || state.doc !== editor.state.doc) return;
      display(page, projection.doc);
      // Embedded fonts can reflow the whole archive on its first paint.
      await page.fonts.ready;
      if (id !== gen || state.doc !== editor.state.doc) return;
      previewReady(page.scrollingElement);
      nav.bind(state.doc, projection.runs);
      showMissing(details, missing);
      message(missing.size ? 'Static · scripts off' : 'Live · scripts off');
    } catch (error) {
      if (id === gen) {
        details.hidden = true;
        message('Preview failed. Try Refresh.', true);
      }
      console.error(error);
    }
  }
  function schedule(wait = 0) {
    clearTimeout(timer);
    const id = ++gen;
    if (!page || pane.hidden) return;
    message('Updating…');
    timer = setTimeout(() => paint(id), wait);
  }
  function ready() {
    page = frame.contentDocument;
    if (!page) return message('Preview frame unavailable.', true);
    page.addEventListener('click', (event) => event.preventDefault());
    nav = navigation(editor, page, following);
    schedule();
  }
  frame.onload = ready;
  frame.srcdoc = frameShell;
  bindControls(pane, button, frame, () => nav?.schedule(true), schedule);
  pane.querySelector('#refresh').onclick = () => {
    details.hidden = true;
    loader = resources(host);
    schedule();
  };

  editor.scrollDOM.addEventListener('scroll', () => {
    if (!pane.hidden) nav?.schedule();
  });
  return (change) => {
    if (pane.hidden) return;
    if (change.docChanged) schedule(160);
    else if (change.selectionSet) nav?.schedule(true);
  };
}
module.exports = { mountPreview };
