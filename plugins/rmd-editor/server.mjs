// Desktop owns file reads and writes. Only the app's preview tool runs the local renderer.
import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const html = readFileSync(new URL('./editor.html', import.meta.url), 'utf8');
// The desktop registry can refresh before an existing chat's server does.
// Keep the entrypoint stable and serve the previous address for open tabs.
const previousUri = 'ui://rmd-editor/source-v2.html';
const viewer = {
  uri: 'ui://rmd-editor/source.html',
  name: 'R Markdown Editor',
  mimeType: 'text/html;profile=mcp-app',
};
const open = {
  name: 'open_rmd',
  title: viewer.name,
  description: 'Open the R Markdown file selected in this desktop tab.',
  inputSchema: {
    type: 'object',
    properties: {
      file: {
        type: 'object',
        properties: { name: { type: 'string' }, resourceUri: { type: 'string' } },
        required: ['name', 'resourceUri'],
      },
    },
    required: ['file'],
  },
  _meta: {
    ui: { resourceUri: viewer.uri, visibility: ['app'] },
    'openai/ui': { entrypoints: [{ type: 'file', extensions: ['.rmd'] }] },
  },
};

const preview = {
  name: 'preview_rmd',
  title: 'Render saved R Markdown with pkgdown or Quarto',
  description: 'Runs the open document’s R code locally and returns a static HTML preview.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  _meta: { ui: { visibility: ['app'] } },
};
const run = promisify(execFile);

function problem(message) {
  return { result: { isError: true, content: [{ type: 'text', text: message }] } };
}

async function render(params) {
  // Desktop injects the file path. The web UI supplies no path, code or flags.
  const path = params._meta?.['openai/resource']?.path;
  if (typeof path !== 'string' || !isAbsolute(path) || !/\.rmd$/i.test(path)
      || Object.keys(params.arguments ?? {}).length) {
    return problem('Reopen a local .Rmd file in Codex to enable preview.');
  }
  // Never retry an isolated render outside its platform's network restrictions.
  const linux = process.platform === 'linux';
  if (!linux && process.platform !== 'darwin') {
    return problem('Preview requires macOS or a Linux agent in WSL2.');
  }
  const [launcher, ...flags] = linux
    ? ['/usr/bin/unshare', '--user', '--map-current-user', '--net', '--']
    : ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny network*)'];
  const env = {
    ...process.env,
    PATH: linux ? '/usr/local/bin:/usr/bin:/bin:/opt/quarto/bin'
      : '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  };
  try {
    const { stdout } = await run(launcher, [...flags, '/bin/sh', './preview.sh', path], {
      // Desktop can replace the installed directory while this server is running.
      // Resolve the path again so the child does not inherit a deleted directory.
      cwd: import.meta.dirname,
      timeout: 90000, maxBuffer: 16 * 1024 * 1024, env,
    });
    if (!stdout.includes('<html')) return problem('The renderer returned no HTML.');
    // Component-only result, never part of the conversation.
    return { result: { content: [], _meta: { html: stdout } } };
  } catch (error) {
    if (linux && (error.code === 'ENOENT' || error.stderr?.startsWith('unshare:'))) {
      return problem('WSL preview needs /usr/bin/unshare with user and network namespaces. ' +
        'Rendering stopped. ' + (error.stderr?.trim().slice(0, 250) || 'Launcher unavailable.'));
    }
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
      return problem('Preview output exceeded the 16 MiB preview limit.');
    if (error.killed) return problem('Preview timed out after 90 seconds.');
    const message = error.stderr?.trim().slice(-1500).replace(/^[\s\S]*?^Error:\s*/m, '');
    return problem(message || 'Could not render the saved file.');
  }
}

async function reply(method, params) {
  switch (method) {
    case 'initialize': {
      const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
      return { result: {
        protocolVersion: supported.includes(params.protocolVersion)
          ? params.protocolVersion : supported[0],
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'rmd-editor', version: '0.3.1' },
      } };
    }
    case 'ping': return { result: {} };
    case 'tools/list': return { result: { tools: [open, preview] } };
    case 'tools/call': {
      if (params.name === preview.name) return render(params);
      const file = params.arguments?.file;
      if (params.name === open.name && typeof file?.name === 'string'
          && /\.rmd$/i.test(file.name) && typeof file.resourceUri === 'string'
          && file.resourceUri) {
        // Desktop supplies the resource handle separately via the tool-input event.
        return { result: { content: [] } };
      }
      return { error: { code: -32602, message: 'Select an R Markdown file.' } };
    }
    case 'resources/list': return { result: { resources: [viewer] } };
    case 'resources/templates/list': return { result: { resourceTemplates: [] } };
    case 'resources/read':
      if (params.uri !== viewer.uri && params.uri !== previousUri) {
        return { error: { code: -32002, message: 'Unknown UI resource.' } };
      }
      return { result: { contents: [{
        ...viewer, uri: params.uri, text: html,
        _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
      }] } };
    default: return { error: { code: -32601, message: 'Method not found.' } };
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    process.stdout.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Invalid JSON."}}\n');
    continue;
  }
  if (request?.id === undefined) continue;
  const response = await reply(request.method, request.params ?? {});
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...response }) + '\n');
}
