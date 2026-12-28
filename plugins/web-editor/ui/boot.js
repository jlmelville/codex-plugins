// This loader sees only the static registry emitted by server/page.mjs.
const cache = new Map();
function load(name) {
  if (!Object.hasOwn(modules, name)) throw Error('Unbundled dependency ' + name);
  if (!cache.has(name)) {
    const entry = { exports: {} };
    cache.set(name, entry);
    modules[name](entry, entry.exports, load);
  }
  return cache.get(name).exports;
}
load('./app.cjs').start();
