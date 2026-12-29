import {
  constants,
  existsSync,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  realpathSync
} from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve, sep, parse } from 'node:path';

const formats = new Map(
  Object.entries({
    '.css': 'text/css',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.png': 'image/png',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif'
  })
);

// An ordinary file grants its own folder. Repositories and Pages use their
// nearest site boundary so nested pages can share a stylesheet and fonts.
function rootFor(dir) {
  for (let p = dir; p !== parse(p).root; p = dirname(p)) {
    if (['.git', '.nojekyll'].some((marker) => existsSync(resolve(p, marker)))) return p;
  }
  return dir;
}

function localFile(root, base, url) {
  if (!url || /[\\:\p{Cc}]/u.test(url) || url.startsWith('//')) return;
  const path = decodeURIComponent(url.split(/[?#]/, 1)[0]);
  const file = path.startsWith('/') ? resolve(root, '.' + path) : resolve(base, path);
  const rel = relative(root, file);
  if (isAbsolute(rel) || rel.split(sep).some((part) => part.startsWith('.'))) return;
  if (!formats.has(extname(file).toLowerCase()) || realpathSync(file) !== file) return;
  return file;
}

const overBudget = { reason: '4 MiB batch limit' };
function readAsset(file, budget) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) return;
    if (info.size > budget) return overBudget;
    const bytes = readFileSync(fd);
    const mime = formats.get(extname(file).toLowerCase());
    const value =
      mime === 'text/css'
        ? bytes.toString('utf8')
        : 'data:' + mime + ';base64,' + bytes.toString('base64');
    return { mime, value };
  } finally {
    closeSync(fd);
  }
}

// One batch for images and sheets, then one for CSS dependencies. Treat a
// missing or unsupported asset as a local omission, never a URL to fetch.
export function assets(page, refs) {
  const base = dirname(realpathSync(page));
  const root = rootFor(base);
  let budget = 4 * 1024 * 1024;
  return refs.map(({ url, sheet }) => {
    try {
      const css = sheet && localFile(root, base, sheet);
      if (sheet && (!css || extname(css).toLowerCase() !== '.css')) return null;
      const file = localFile(root, css ? dirname(css) : base, url);
      if (!file) return null;
      const asset = readAsset(file, budget);
      if (!asset?.mime) return asset ?? null;
      const size = Buffer.byteLength(JSON.stringify(asset));
      if (size > budget) return overBudget;
      budget -= size;
      return asset;
    } catch {
      return null;
    }
  });
}
