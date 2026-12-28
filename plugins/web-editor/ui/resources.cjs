const { maxItems, maxURL } = require('protocol');
// Resolve ordinary literal CSS url() references relative to their sheet.
// Complex expressions and imports are unsupported. The frame's policy is
// the network boundary, independent of whether a URL can be rewritten.
const cssUrl = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^'"()\s]+))\s*\)/gi;
function resources(host) {
  const cache = new Map();
  const key = (url, sheet) => JSON.stringify([sheet, url]);
  async function load(refs) {
    const needed = new Map();
    for (const ref of refs) {
      const id = key(ref.url, ref.sheet);
      if (ref.url.length <= maxURL && !cache.has(id)) needed.set(id, ref);
    }
    if (!needed.size) return;
    const batch = [...needed.values()].slice(0, maxItems);
    const { items } = await host.assets(batch);
    batch.forEach(({ url, sheet }, i) => cache.set(key(url, sheet), items[i]));
  }
  function dependencies(sheets) {
    const refs = [];
    for (const sheet of sheets) {
      if (sheet.url) {
        const item = cache.get(key(sheet.url));
        if (item?.mime !== 'text/css') {
          continue;
        }
        sheet.css = item.value;
      }
      for (const [, a, b, c] of sheet.css.matchAll(cssUrl)) {
        const url = a || b || c;
        if (!/^(?:data:|#)/i.test(url)) refs.push({ url, sheet: sheet.url });
      }
    }
    return refs;
  }
  async function hydrate({ doc, images, sheets }) {
    let missing = 0;
    await load([...images, ...sheets].filter((x) => x.url).map(({ url }) => ({ url })));
    for (const image of images) {
      const item = cache.get(key(image.url));
      if (item?.mime.startsWith('image/')) image.node.setAttribute(image.attr, item.value);
      else missing++;
    }
    const refs = dependencies(sheets);
    missing += sheets.filter((s) => s.css === undefined).length;
    await load(refs);
    for (const sheet of sheets) {
      if (!sheet.css) continue;
      const style = doc.createElement('style');
      if (sheet.media) style.media = sheet.media;
      style.textContent = sheet.css.replace(cssUrl, (whole, a, b, c) => {
        const url = a || b || c;
        if (/^(?:data:|#)/i.test(url)) return whole;
        const item = cache.get(key(url, sheet.url));
        if (!item || item.mime === 'text/css') {
          missing++;
          return 'none';
        }
        return 'url("' + item.value + '")';
      });
      doc.head.append(style);
    }
    return missing;
  }
  return { hydrate, clear: () => cache.clear() };
}
module.exports = { resources };
