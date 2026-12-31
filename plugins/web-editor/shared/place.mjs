// The app never chooses a path, and the selected file is never opened here.
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

const percent = { type: 'integer', minimum: 25, maximum: 75 };
const flag = { type: 'boolean' };
const number = { type: 'integer', minimum: 0, maximum: 0xffffffff };
const fields = 'revision anchor head source preview cell identity offset top'.split(' ');

function schema(properties, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}
const records = {
  preferences: schema({ width: percent, height: percent, follow: flag, code: flag }),
  position: schema(Object.fromEntries(fields.map((key) => [key, number])), ['revision'])
};

export function placeTool(name) {
  return {
    name,
    description: 'Remember layout and reading position for the selected document locally.',
    inputSchema: schema({ ...records, clear: { type: 'boolean', const: true } }, []),
    _meta: { ui: { visibility: ['app'] } }
  };
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Enforce the same narrow set of numeric and boolean fields in both directions.
function valid(key, record) {
  if (!Object.hasOwn(records, key) || !object(record)) return false;
  const { properties, required } = records[key];
  return (
    required.every((k) => Object.hasOwn(record, k)) &&
    Object.entries(record).every(([k, value]) => {
      if (!Object.hasOwn(properties, k)) return false;
      const rule = properties[k];
      if (rule === flag) return typeof value === 'boolean';
      return Number.isInteger(value) && value >= rule.minimum && value <= rule.maximum;
    })
  );
}

export function readRecord(file, limit = 512) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let fd;
  try {
    fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > limit) return;
    const bytes = Buffer.alloc(info.size);
    if (fs.readSync(fd, bytes) === info.size) return JSON.parse(bytes.toString());
  } catch (error) {
    if (!(error instanceof SyntaxError) && !['ENOENT', 'ELOOP'].includes(error.code)) throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writeRecord(file, record) {
  const temp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(temp, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export function documentStore(path) {
  const directory = process.env.PLUGIN_DATA || '';
  if (!isAbsolute(directory)) throw Error();
  const root = resolve(directory);
  if (root === '/' || !fs.lstatSync(root).isDirectory()) throw Error();
  const id = createHash('sha256').update(path).digest('hex');
  return { root, id };
}

function recordPaths(path) {
  const { root, id } = documentStore(path);
  return {
    preferences: join(root, 'preferences-v1.json'),
    position: join(root, 'position-v1-' + id + '.json')
  };
}

function store(path, args) {
  if (!object(args)) throw Error();
  const files = recordPaths(path);
  const entries = Object.entries(args);
  const result = {};
  if (!entries.length) {
    for (const [key, file] of Object.entries(files)) {
      const record = readRecord(file);
      if (valid(key, record)) result[key] = record;
    }
  } else if (args.clear === true && entries.length === 1) {
    fs.rmSync(files.position, { force: true });
  } else {
    if (!entries.every(([key, value]) => valid(key, value))) throw Error();
    for (const [key, value] of entries) writeRecord(files[key], value);
  }
  return result;
}

export function editorPlace(path, args = {}) {
  try {
    return { content: [], _meta: store(path, args) };
  } catch {
    return { isError: true, content: [{ type: 'text', text: 'Editor position unavailable.' }] };
  }
}
