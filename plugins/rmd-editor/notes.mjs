// The writer can address a document by name, never open it. Only the
// desktop reader gets note content, using its own selected-file metadata.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, linkSync, openSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { documentStore, readRecord } from './place.mjs';
import { runPreview } from './renderer.mjs';

const string = (maxLength) => ({ type: 'string', minLength: 1, maxLength });
const fields = {
  anchor: { ...string(500), description: 'An exact, unique quote from the R Markdown source.' },
  title: string(120),
  note: string(2400),
  question: string(800),
  kind: { type: 'string', enum: ['Check', 'Explore', 'In draft', 'In source'] }
};
const notes = {
  type: 'array',
  minItems: 1,
  maxItems: 32,
  items: {
    type: 'object',
    properties: fields,
    required: ['anchor', 'title', 'note'],
    additionalProperties: false
  }
};
const article = { ...string(4096), description: 'Exact absolute local path ending in .Rmd.' };
const maxBytes = 96 * 1024;
const maxBatches = 64;
export const notesTool = {
  name: 'add_rmd_notes',
  title: 'Add private R Markdown reading notes',
  description:
    'Use the reading-notes skill to annotate R Markdown or restore a private portable review. ' +
    'This call adds notes on this machine. ' +
    'Use the exact path and unique quotes from source you already have permission to read. ' +
    'Preserve existing review comments verbatim. Add commentary or a separate question only ' +
    'on request. Markdown and TeX math display locally. This tool cannot check ' +
    'the path or quotes, read the article, edit it or replace previous notes. Up to 96 KiB.',
  inputSchema: {
    type: 'object',
    properties: { article, notes },
    required: ['article', 'notes'],
    additionalProperties: false
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  },
  _meta: { ui: { visibility: ['model'] } }
};

export const readerTool = {
  name: 'rmd_notes',
  description: 'Show reading notes for the selected R Markdown article.',
  inputSchema: {
    type: 'object',
    properties: {
      render: { type: 'integer', minimum: 0, description: 'Index of the note to typeset.' }
    },
    additionalProperties: false
  },
  _meta: { ui: { visibility: ['app'] } }
};

function validField(key, value) {
  if (!Object.hasOwn(fields, key) || typeof value !== 'string') return false;
  const rule = fields[key];
  if (rule.enum) return rule.enum.includes(value);
  return value.length <= rule.maxLength && !!value.trim() && !value.includes('\0');
}

function validNote(item) {
  return (
    item !== null &&
    typeof item === 'object' &&
    notes.items.required.every((key) => Object.hasOwn(item, key)) &&
    Object.entries(item).every(([key, value]) => validField(key, value))
  );
}

function validBatch(items) {
  return (
    Array.isArray(items) &&
    items.length >= notes.minItems &&
    items.length <= notes.maxItems &&
    items.every(validNote)
  );
}

function batches(path) {
  const { root, id } = documentStore(path);
  const prefix = 'reading-v1-' + id + '-';
  const names = readdirSync(root).filter(
    (name) => name.startsWith(prefix) && /^[0-9a-f]{64}\.json$/.test(name.slice(prefix.length))
  );
  return { root, prefix, names };
}

function failure(text) {
  return { isError: true, content: [{ type: 'text', text }] };
}

function batchName(prefix, body) {
  return prefix + createHash('sha256').update(body).digest('hex') + '.json';
}

// Verify the same record the editor will show before confirming a retry.
function loadBatch({ root, prefix }, name) {
  const row = readRecord(join(root, name), maxBytes + 128);
  if (!Number.isSafeInteger(row?.created) || !validBatch(row.notes)) return;
  if (batchName(prefix, JSON.stringify(row.notes, Object.keys(fields))) === name) return row;
}

// Publish only complete records. Unlike rename, a link cannot clobber
// another writer's submission. Both names are in the same private directory.
function publish(root, name, body) {
  const staging = join(root, randomUUID() + '.tmp');
  const fd = openSync(staging, 'wx', 0o600);
  try {
    writeFileSync(fd, body);
    try {
      linkSync(staging, join(root, name));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  } finally {
    closeSync(fd);
    unlinkSync(staging);
  }
}

// Every submission is independent, even across simultaneous plugin processes.
// Canonical field order makes a retry harmless. Never replace an existing file.
export function addNotes(path, args) {
  if (Object.keys(args).length !== 2 || path.length > article.maxLength || !validBatch(args.notes))
    return failure('Supply an article path and 1–32 plain-text notes matching the schema.');
  const body = JSON.stringify(args.notes, Object.keys(fields));
  if (Buffer.byteLength(body) > maxBytes) return failure('Submit fewer notes at a time (96 KiB).');
  try {
    const store = batches(path);
    const name = batchName(store.prefix, body);
    if (!store.names.includes(name)) {
      if (store.names.length >= maxBatches)
        return failure('The local reading note store for this article is full.');
      publish(store.root, name, JSON.stringify({ created: Date.now(), notes: args.notes }));
    }
    if (!loadBatch(store, name)) return failure('Could not confirm the saved reading notes.');
  } catch {
    return failure('Could not save reading notes in local plugin data.');
  }
  return {
    content: [
      {
        type: 'text',
        text: 'Reading notes saved locally for the supplied path. Reopen the article or refresh Notes. The source and quotes were not checked.'
      }
    ]
  };
}

// Only the selected article's stored text goes to Pandoc. No R, shell,
// filters, project settings, file arguments or user-supplied reader options.
function typeset(text) {
  const tools =
    process.platform === 'darwin'
      ? '/Applications/RStudio.app/Contents/Resources/app/quarto/bin/tools'
      : '/opt/quarto/bin/tools';
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const env = {
    HOME: '/var/empty',
    LANG: 'en_US.UTF-8',
    PATH: `${tools}/${arch}:${tools}:/opt/homebrew/bin:/usr/local/bin:/usr/bin`
  };
  return runPreview(
    'pandoc',
    [
      '--sandbox',
      '--from=markdown_strict-raw_html+tex_math_dollars+tex_math_single_backslash+pipe_tables' +
        '+fenced_code_blocks+backtick_code_blocks+strikeout+intraword_underscores+lists_without_preceding_blankline',
      '--to=html5',
      '--mathml',
      '--wrap=none',
      '--no-highlight'
    ],
    text,
    { env, timeout: 5000, limit: 512 * 1024 }
  );
}

async function renderNote(item) {
  const { note, question } = item;
  try {
    const html = await typeset(note);
    const questionHtml = question && (await typeset(question));
    return { content: [], _meta: { note, question, html, questionHtml } };
  } catch {
    return failure('Could not format this note with local Pandoc.');
  }
}

export function readNotes(path, args = {}) {
  if (!process.env.PLUGIN_DATA) return { content: [], _meta: { unavailable: true } };
  try {
    const store = batches(path);
    const valid = [];
    for (const name of store.names.slice(0, maxBatches)) {
      const row = loadBatch(store, name);
      if (row) valid.push(row);
    }
    valid.sort((a, b) => b.created - a.created);
    const items = valid.flatMap((batch) => batch.notes);
    const keys = Object.keys(args);
    if (keys.length) {
      if (keys.length !== 1 || !Number.isInteger(args.render) || !items[args.render])
        return failure('Select a reading note from this article.');
      return renderNote(items[args.render]);
    }
    return {
      content: [],
      _meta: { notes: items, incomplete: valid.length !== store.names.length }
    };
  } catch {
    return failure('Could not load local reading notes.');
  }
}
