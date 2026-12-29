const { maxItems, maxURL } = require('protocol');
// Resolve ordinary literal CSS url() references relative to their sheet.
// Complex expressions and imports are unsupported. The frame's policy is
// the network boundary, independent of whether a URL can be rewritten.
const cssUrl = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^'"()\s]+))\s*\)/gi;
const nonlocal = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const key = (url, sheet) => JSON.stringify([sheet, url]);

// Cache one complete batch per pass. A warm cache must not change who gets
// the first 128 slots or how much of the byte budget remains for each file.
function batchLoader(host) {
  let cache;
  return async (refs) => {
    const batch = new Map();
    for (const { url, sheet } of refs) {
      if (!url || url.length > maxURL || nonlocal.test(url)) continue;
      batch.set(key(url, sheet), { url, sheet });
      if (batch.size === maxItems) break;
    }
    const signature = JSON.stringify([...batch.keys()]);
    if (signature !== cache?.signature) {
      const items = batch.size ? (await host.assets([...batch.values()])).items : [];
      cache = { signature, items: new Map([...batch.keys()].map((id, i) => [id, items[i]])) };
    }
    return cache.items;
  };
}

function asset(items, url, sheet, type, missing) {
  const id = key(url, sheet);
  const item = items.get(id);
  if (type.test(item?.mime)) return item.value;
  let reason = item?.reason ?? 'Missing or unsupported file';
  if (nonlocal.test(url)) reason = 'Non-local URL';
  else if (url.length > maxURL) reason = 'URL too long';
  else if (!items.has(id)) reason = maxItems + '-reference limit';
  else if (item?.mime) reason = 'Unexpected file type';
  const label = url.length > maxURL ? url.slice(0, 100) + '…' : url;
  missing.add(reason + ' · ' + label + (sheet ? ' (from ' + sheet + ')' : ''));
}

function dependencies(sheets, files, missing) {
  const refs = [];
  for (const sheet of sheets) {
    if (sheet.url) sheet.css = asset(files, sheet.url, undefined, /^text\/css$/, missing);
    if (!sheet.css) continue;
    for (const [, a, b, c] of sheet.css.matchAll(cssUrl)) {
      const url = a || b || c;
      if (!/^(?:data:|#)/i.test(url)) refs.push({ url, sheet: sheet.url });
    }
  }
  return refs;
}

function resources(host) {
  const loadPage = batchLoader(host);
  const loadCss = batchLoader(host);
  async function hydrate({ doc, images, sheets }) {
    const missing = new Set();
    const files = await loadPage([...sheets, ...images]);
    for (const image of images) {
      const data = asset(files, image.url, undefined, /^image\//, missing);
      if (data) image.node.setAttribute(image.attr, data);
    }
    for (const node of doc.querySelectorAll('[style]')) {
      sheets.push({ node, css: node.getAttribute('style') });
    }
    const embedded = await loadCss(dependencies(sheets, files, missing));
    for (const sheet of sheets) {
      if (!sheet.css) continue;
      const css = sheet.css.replace(cssUrl, (whole, a, b, c) => {
        const url = a || b || c;
        if (/^(?:data:|#)/i.test(url)) return whole;
        const data = asset(embedded, url, sheet.url, /^(?:image|font)\//, missing);
        return data ? 'url("' + data + '")' : 'none';
      });
      if (sheet.node) {
        sheet.node.setAttribute('style', css);
      } else {
        const style = doc.createElement('style');
        if (sheet.media) style.media = sheet.media;
        style.textContent = css;
        doc.head.append(style);
      }
    }
    return missing;
  }
  return { hydrate };
}
module.exports = { resources };
