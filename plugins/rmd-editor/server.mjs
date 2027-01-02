// Desktop owns the selected document. Local renderers and the formatter are app-only.
import { runPreview, maxBytes, typeset } from './renderer.mjs';
import { editorPlace, placeTool } from './place.mjs';
import { addNotes, notesTool, readNotes, readerTool } from './notes.mjs';
import { execFile } from 'node:child_process';
import { basename, dirname, extname, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const local = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const manifest = JSON.parse(local('./plugin.json'));
const html = local('./editor.html')
  .replace(/\/\* ([a-z]+\.js|editor\.css|panes\.css|markdown\.css) \*\//g, (_, file) => local(file))
  .replace('{{version}}', manifest.version)
  .replace('/* vendor */', () => local('./vendor/codemirror.js'));
// The desktop registry can refresh before an existing chat's server does.
// Keep the entrypoint stable and serve the previous address for open tabs.
const previousUri = 'ui://rmd-editor/source-v2.html';
const viewer = {
  uri: 'ui://rmd-editor/source.html',
  name: manifest.extensions['com.openai'].interface.displayName,
  mimeType: 'text/html;profile=mcp-app'
};
const extensions = ['.rmd', '.md', '.markdown'];
const supportedFile = (name) =>
  typeof name === 'string' && extensions.includes(extname(name).toLowerCase());
const isRmd = (name) => extname(name).toLowerCase() === '.rmd';
const open = {
  name: 'open_rmd',
  title: viewer.name,
  description: 'Open the Markdown or R Markdown file selected in this desktop tab.',
  inputSchema: {
    type: 'object',
    properties: {
      file: {
        type: 'object',
        properties: { name: { type: 'string' }, resourceUri: { type: 'string' } },
        required: ['name', 'resourceUri']
      }
    },
    required: ['file']
  },
  _meta: {
    ui: { resourceUri: viewer.uri, visibility: ['app'] },
    'openai/ui': { entrypoints: [{ type: 'file', extensions }] }
  }
};

const preview = {
  name: 'preview_rmd',
  title: 'Render saved R Markdown with pkgdown or Quarto',
  description: 'Runs the open document’s R code locally and returns a static HTML preview.',
  inputSchema: {
    type: 'object',
    properties: { expected: { type: 'string' } },
    required: ['expected'],
    additionalProperties: false
  },
  _meta: { ui: { visibility: ['app'] } }
};
const markdown = {
  name: 'preview_markdown',
  title: 'Preview a Markdown draft locally',
  description: 'Typeset the current text with Pandoc without saving or running code.',
  inputSchema: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: false
  },
  _meta: { ui: { visibility: ['app'] } }
};
const format = {
  ...markdown,
  name: 'format_markdown',
  title: 'Format a Markdown draft',
  description: 'Return the formatted draft from an offline temporary copy without saving the file.'
};
const baseline = {
  name: 'review_rmd',
  title: 'Read the last committed version of the open Markdown file',
  description: 'Compare against the local Git commit without staging, saving or rendering.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  _meta: { ui: { visibility: ['app'] } }
};
const place = placeTool('rmd_place');
const fileTools = [preview, markdown, format, baseline, place, readerTool];
const run = promisify(execFile);

function problem(message) {
  return { result: { isError: true, content: [{ type: 'text', text: message }] } };
}

// App tools operate only on the file identified by Desktop. The frame cannot
// choose a path, Git revision, renderer flags or command.
function articlePath(path) {
  return supportedFile(path) && isAbsolute(path) && !path.includes('\0') ? path : null;
}

async function committed(path) {
  // Read a raw blob. No checkouts, external diff drivers, text conversion,
  // lazy fetches or inherited Git environment that could redirect the lookup.
  const git = (...args) =>
    run('/usr/bin/git', ['--no-replace-objects', '-c', 'core.fsmonitor=false', ...args], {
      cwd: dirname(path),
      timeout: 5000,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'buffer',
      env: {
        PATH: '/usr/bin:/bin',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_ALLOW_PROTOCOL: '',
        GIT_NO_LAZY_FETCH: '1',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0'
      }
    });
  try {
    const revision = (await git('rev-parse', '--verify', 'HEAD')).stdout.toString().trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision)) throw new Error();
    const { stdout } = await git('cat-file', 'blob', revision + ':./' + basename(path));
    const original = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(stdout);
    if (original.includes('\0')) throw new Error();
    return { result: { content: [], _meta: { original, revision } } };
  } catch {
    return problem('No readable local Git version. Comparing with the text at open.');
  }
}

function isolatedScript(script, argument, input, environment, timeout) {
  const linux = process.platform === 'linux';
  if (!linux && process.platform !== 'darwin') throw new Error('Unsupported host');
  const [launcher, ...flags] = linux
    ? ['/usr/bin/unshare', '--user', '--map-current-user', '--net', '--']
    : ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny network*)'];
  const env = {
    ...environment,
    PATH: linux
      ? '/usr/local/bin:/usr/bin:/bin:/opt/quarto/bin'
      : '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  };
  return runPreview(launcher, [...flags, '/bin/sh', script, argument], input, { env, timeout });
}

async function render(path, expected) {
  // Never retry an isolated render outside its platform's network restrictions.
  const linux = process.platform === 'linux';
  if (!linux && process.platform !== 'darwin') {
    return problem('Preview requires macOS or a Linux agent in WSL2.');
  }
  try {
    const stdout = await isolatedScript('./preview.sh', path, expected, process.env);
    if (!stdout.includes('<html')) return problem('The renderer returned no HTML.');
    // Component-only result, never part of the conversation.
    return { result: { content: [], _meta: { html: stdout } } };
  } catch (error) {
    return renderError(error, linux);
  }
}

function renderError({ code, stderr = '', killed }, linux) {
  if (code === 42 && stderr.trim() === 'Source changed before preview.')
    return { result: { content: [], _meta: { sourceChanged: true } } };
  if (linux && (code === 'ENOENT' || stderr.startsWith('unshare:'))) {
    return problem(
      'WSL preview needs /usr/bin/unshare with user and network namespaces. ' +
        'Rendering stopped. ' +
        (stderr.trim().slice(0, 250) || 'Launcher unavailable.')
    );
  }
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    return problem('Preview output exceeded the 16 MiB preview limit.');
  if (killed) return problem('Preview timed out after 90 seconds.');
  const message = stderr
    .trim()
    .slice(-1500)
    .replace(/^[\s\S]*?^Error:\s*/m, '');
  return problem(message || 'Could not render the saved file.');
}

// The document cannot supply a command, config, working directory or filename.
// NEWS gets the shared formatter's first-entry rule even for an unsaved draft.
async function proposeFormat(path, text) {
  const name = basename(path).toLowerCase() === 'news.md' ? 'NEWS.md' : 'draft.md';
  const { HOME, TMPDIR, UV_CACHE_DIR } = process.env;
  try {
    const output = await isolatedScript(
      './format.sh',
      name,
      text,
      {
        HOME,
        TMPDIR,
        UV_CACHE_DIR,
        LANG: 'en_US.UTF-8',
        UV_OFFLINE: '1',
        UV_NO_CONFIG: '1',
        UV_PYTHON_DOWNLOADS: 'never'
      },
      10000
    );
    return { result: { content: [], _meta: { text: output, news: name === 'NEWS.md' } } };
  } catch ({ stderr = '', killed }) {
    if (killed) return problem('Formatting timed out. The draft is unchanged.');
    const reason = stderr.match(/^format-markdown: (?:NEWS|draft)\.md: (.+)$/m)?.[1];
    if (reason && !reason.includes('uvx') && !reason.includes('/'))
      return problem('No changes proposed. ' + reason);
    return problem('Formatting needs the local Markdown formatter and its cached offline tools.');
  }
}

async function renderMarkdown(text) {
  try {
    const output = await typeset(text, { document: true });
    return { result: { content: [], _meta: { html: output } } };
  } catch {
    return problem('Could not preview the draft with local Pandoc.');
  }
}

const invalid = () => problem('Reopen a local .Rmd, .md or .markdown file in Codex.');

async function fileTool(path, params) {
  if (!path) return invalid();
  if (params.name === place.name) return { result: editorPlace(path, params.arguments) };
  const args = params.arguments ?? {};
  const count = Object.keys(args).length;
  if (params.name === readerTool.name) return { result: await readNotes(path, args) };
  if (params.name === baseline.name && count === 0) return committed(path);
  if (count !== 1) return invalid();
  return previewTool(path, params.name, args);
}

function previewTool(path, name, args) {
  if (isRmd(path)) {
    if (name !== preview.name || typeof args.expected !== 'string') return invalid();
    return render(path, args.expected);
  }
  if (typeof args.text !== 'string') return invalid();
  if (name === format.name) return proposeFormat(path, args.text);
  if (name === markdown.name) return renderMarkdown(args.text);
  return invalid();
}

function toolCall(params) {
  const selected = params._meta?.['openai/resource'];
  if (params.name === notesTool.name) {
    const path = articlePath(params.arguments?.article);
    if (!path || selected) return problem('Supply an absolute .Rmd, .md or .markdown path.');
    return { result: addNotes(path, params.arguments) };
  }
  if (fileTools.some((tool) => tool.name === params.name))
    return fileTool(articlePath(selected?.path), params);
  return openFile(params);
}

function openFile(params) {
  const file = params.arguments?.file;
  if (
    params.name === open.name &&
    supportedFile(file?.name) &&
    typeof file.resourceUri === 'string' &&
    file.resourceUri
  ) {
    // Desktop supplies the resource handle separately via the tool-input event.
    return { result: { content: [] } };
  }
  return { error: { code: -32602, message: 'Select a Markdown or R Markdown file.' } };
}

async function reply(method, params) {
  switch (method) {
    case 'initialize': {
      const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
      return {
        result: {
          protocolVersion: supported.includes(params.protocolVersion)
            ? params.protocolVersion
            : supported[0],
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: manifest.name, version: manifest.version }
        }
      };
    }
    case 'ping':
      return { result: {} };
    case 'tools/list':
      return { result: { tools: [open, ...fileTools, notesTool] } };
    case 'tools/call':
      return toolCall(params);
    case 'resources/list':
      return { result: { resources: [viewer] } };
    case 'resources/templates/list':
      return { result: { resourceTemplates: [] } };
    case 'resources/read':
      if (params.uri !== viewer.uri && params.uri !== previousUri) {
        return { error: { code: -32002, message: 'Unknown UI resource.' } };
      }
      return {
        result: {
          contents: [
            {
              ...viewer,
              uri: params.uri,
              text: html,
              _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } }
            }
          ]
        }
      };
    default:
      return { error: { code: -32601, message: 'Method not found.' } };
  }
}

// JSON escaping can push an otherwise valid render past the desktop line limit.
function encodeReply(id, response) {
  const encode = (value) => JSON.stringify({ jsonrpc: '2.0', id, ...value });
  const line = encode(response);
  return Buffer.byteLength(line) <= maxBytes
    ? line
    : encode(problem('The encoded response exceeded the 16 MiB limit.'));
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    process.stdout.write(
      '{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Invalid JSON."}}\n'
    );
    continue;
  }
  if (request?.id === undefined) continue;
  const response = await reply(request.method, request.params ?? {});
  process.stdout.write(encodeReply(request.id, response) + '\n');
}
