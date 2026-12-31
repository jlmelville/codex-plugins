// A small checksum is only a navigation hint. Saves always use the host's
// fresh version, never this value. No source, paths or IDs go into the record.
function placeStamp(text) {
  let stamp = 2166136261;
  for (let i = 0; i < text.length; ++i) stamp = Math.imul(stamp ^ text.charCodeAt(i), 16777619);
  return stamp >>> 0;
}

// One document and one helper connection per file viewer. Leave editing
// independent of whether the host has provisioned a persistent directory.
let places;
function placeChanged() {
  places?.schedule();
}
function flushPlace() {
  return places?.flush();
}
function previewReady(element) {
  places?.preview(element);
}

async function rememberPlace(call, source) {
  const activity = new AbortController();
  let started = false;
  for (const event of ['keydown', 'pointerdown', 'wheel', 'input'])
    document.addEventListener(event, () => (started = true), {
      signal: activity.signal,
      capture: true
    });
  try {
    const result = await call({});
    if (result?.isError || !result?._meta) return;
    const { preferences, position } = result._meta;
    let top;
    if (!started) {
      if (preferences) panePreferences.restore(preferences);
      if (position && source.restore(position)) top = position.preview;
    }
    places = trackPlace(call, source, top);
  } catch {
    // A missing helper or unreadable preferences must not prevent opening a file.
  } finally {
    activity.abort();
  }
}

function trackPlace(call, source, initialTop) {
  let timer,
    settings,
    forgotten = false;
  // A delayed write must finish before a later Forget can remove it.
  let pending = Promise.resolve();
  const preview = previewPosition(initialTop);
  const forget = document.createElement('button');
  forget.type = 'button';
  forget.title = 'Remove the saved position for this file and stop remembering it until reopened';
  forget.textContent = 'Forget place';
  document.querySelector('#reference').after(forget);
  function write(args) {
    pending = pending
      .then(() => call(args))
      .then((result) => {
        if (result?.isError) throw Error();
        if (args.clear) forget.textContent = 'Place forgotten';
      })
      .catch(() => {
        forget.textContent = 'Place unavailable';
        forget.disabled = true;
      });
    return pending;
  }
  function flush() {
    if (!timer) return pending;
    clearTimeout(timer);
    timer = null;
    const args = {};
    if (settings) args.preferences = settings;
    settings = null;
    const position = !forgotten && source.capture();
    if (position) {
      const top = preview.top();
      if (top !== undefined) position.preview = top;
      args.position = position;
    }
    return Object.keys(args).length ? write(args) : pending;
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(flush, 220);
  }
  forget.onclick = () => {
    forgotten = true;
    forget.disabled = true;
    write({ clear: true });
  };
  panePreferences.changed = () => {
    settings = panePreferences.capture();
    schedule();
  };
  source.scroller.addEventListener('scroll', schedule);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
  });
  window.addEventListener('pagehide', flush);
  return { schedule, flush, preview: preview.attach };
}

// A preview is built on demand. A paused preview may be far from the
// source and has to wait for the new document or the stored plots.
function previewPosition(initialTop) {
  let current,
    top = initialTop;
  const pane = document.querySelector('#pane');
  function attach(element) {
    if (!element || element === current) return;
    const first = !current;
    current = element;
    if (
      first &&
      top !== undefined &&
      !element.scrollTop &&
      !document.querySelector('#follow').checked
    )
      element.scrollTop = top;
    const target = element === pane ? pane : element.ownerDocument;
    target.addEventListener('scroll', () => {
      if (current !== element || pane.hidden) return;
      top = Math.max(0, Math.round(element.scrollTop));
      placeChanged();
    });
  }
  return { attach, top: () => top };
}
