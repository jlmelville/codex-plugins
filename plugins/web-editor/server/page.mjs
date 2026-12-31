import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
export const manifest = JSON.parse(read('plugin.json'));

// Codex serves one inline UI resource. Bundle only our installed, flat modules
// and the reviewed CommonJS entry points. No dynamic evaluation or CDN.
export function page() {
  const modules = readdirSync(new URL('ui/', root))
    .filter((name) => name.endsWith('.cjs'))
    .sort();
  const parts = modules.map(
    (name) =>
      JSON.stringify('./' + name) +
      ': function(module,exports,require){\n' +
      read('ui/' + name) +
      '\n}'
  );
  parts.push('protocol: function(module){\n' + read('protocol.cjs') + '\n}');
  const js = [
    '(() => {\n"use strict";',
    read('vendor/codemirror.js'),
    'const modules = {...packages,' + parts.join(',\n') + '};',
    read('ui/boot.js'),
    '})();'
  ]
    .join('\n')
    .replace('/* shared review */', () => read('shared/review.js'))
    .replace('/* shared replace */', () => read('shared/replace.js'))
    .replace('/* shared changes */', () => read('shared/changes.js'))
    .replace('/* shared passages */', () => read('shared/passages.js'))
    .replace('/* shared find */', () => read('shared/find.js'))
    .replace('/* shared disk */', () => read('shared/disk.js'))
    .replace('/* shared locations */', () => read('shared/locations.js'))
    .replace('/* shared outline */', () => read('shared/outline.js'))
    .replace('/* shared panes */', () => read('shared/panes.js'))
    .replace('/* shared place */', () => read('shared/place.js'))
    .replace('{{version}}', manifest.version);
  if (/<\/script|<!--/i.test(js)) throw Error('Unsafe sequence in the installed UI');
  return read('ui/editor.html')
    .replace('/* editor styles */', () => read('ui/editor.css'))
    .replace('/* panes.css */', () => read('shared/panes.css'))
    .replace('/* application */', () => js);
}
