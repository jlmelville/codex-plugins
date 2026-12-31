// Exercise the installed protocol and UI. Supply only the desktop's selected
// file, conditional text writes and (on hosts without R) rendered HTML.
import { strict as assert } from 'node:assert';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { accessSync, constants, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createHash } from 'node:crypto';

function launcher(name, dataDir) {
  const { plugins } = JSON.parse(readFileSync('.agents/plugins/marketplace.json'));
  const root = resolve(plugins.find((p) => p.name === name).source.path);
  const server = JSON.parse(readFileSync(resolve(root, 'mcp.json'))).mcpServers[name];
  assert.equal(server.type, 'stdio');
  let { command, args } = server;
  // The CI namespace wrapper below bypasses the portable launcher.
  accessSync(resolve(root, command), constants.X_OK);
  if (process.env.CI_NETNS === '1' && ['notebook-editor', 'web-editor'].includes(name)) {
    command = '/usr/bin/python3';
    args = ['-I', '-B', '-S', resolve('tests/ci_netns.py'), name];
  }
  return spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...server.env, PLUGIN_ROOT: root, PLUGIN_DATA: dataDir ?? '' },
    stdio: ['pipe', 'pipe', 'inherit']
  });
}

export async function startServer(t, name, path, dataDir) {
  const child = launcher(name, dataDir);
  const messages = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(async () => {
    if (child.exitCode !== null) return;
    const exited = once(child, 'exit');
    child.stdin.end();
    assert.equal((await exited)[0], 0);
  });
  let seq = 0;
  async function rpc(method, params = {}) {
    const id = ++seq;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    const { value } = await messages.next();
    assert.ok(value, 'server stopped');
    const reply = JSON.parse(value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  }
  const init = await rpc('initialize', { protocolVersion: '2025-11-25' });
  assert.equal(init.serverInfo.name, name);
  const { tools } = await rpc('tools/list');
  const entry = tools.find((tool) => tool._meta.ui.resourceUri);
  const uri = entry._meta.ui.resourceUri;
  const [page] = (await rpc('resources/read', { uri })).contents;
  return {
    tools,
    entry,
    html: page.text,
    callAsAgent: (params) => rpc('tools/call', params),
    call: (params, selected = path) =>
      rpc('tools/call', { ...params, _meta: { 'openai/resource': { path: selected } } })
  };
}

const version = (text) => createHash('sha256').update(text).digest('hex');
function desktopFile(path, file, method, params) {
  assert.equal(params.uri, file.resourceUri);
  const text = readFileSync(path, 'utf8');
  const etag = version(text);
  if (method === 'resources/read') {
    return {
      contents: [
        { uri: file.resourceUri, text, _meta: { 'openai/resource': { writable: true, etag } } }
      ]
    };
  }
  assert.equal(method, 'openai/resources/write');
  if (params.ifMatch !== etag) return { outcome: 'conflict' };
  writeFileSync(path, params.text);
  return { outcome: 'saved', etag: version(params.text) };
}

function renderFixture(path, expected) {
  const snapshot = readFileSync(path);
  if (!snapshot.equals(Buffer.from(expected))) return { _meta: { sourceChanged: true } };
  // CI doesn't run R. Exercise the display boundary with Pandoc on saved
  // bytes and active content the preview must discard.
  const body = execFileSync(
    'pandoc',
    ['--sandbox', '-f', 'markdown', '--lua-filter', 'plugins/rmd-editor/math.lua', '--mathml'],
    {
      input: snapshot,
      encoding: 'utf8'
    }
  );
  return {
    _meta: {
      html:
        '<html><body><main>' +
        body +
        '</main><script>throw Error()</script><iframe></iframe></body></html>'
    }
  };
}

// Only the host page may relay requests. Playwright bindings also exist
// inside preview frames and survive navigation away from the editor.
export async function open(t, page, name, path, options = {}) {
  const { host, quarto = process.env.TEST_QUARTO === '1' } = options;
  const plugin = await startServer(t, name, path, options.dataDir);
  const file = { name: basename(path), resourceUri: 'desktop://selected' };
  await page.exposeBinding('relay', async ({ frame }, method, params) => {
    assert.ok(frame === page.mainFrame() && frame.url() === (host?.url ?? 'about:blank'));
    if (method === 'ui/initialize') return {};
    if (method === 'tools/call') {
      if (params.name === 'preview_rmd' && !quarto)
        return renderFixture(path, params.arguments.expected);
      return plugin.call(params);
    }
    assert.ok(['rmd-editor', 'web-editor'].includes(name));
    return desktopFile(path, file, method, params);
  });
  const shell =
    '<style>body{margin:0}iframe{width:100%;height:100%;border:0}</style><iframe sandbox="allow-scripts allow-same-origin"></iframe>';
  const attach = () =>
    page.evaluate(
      ({ html, handle }) => {
        const frame = document.querySelector('iframe');
        window.onmessage = async (event) => {
          if (event.source !== frame.contentWindow) return;
          const { method, params, id } = event.data;
          const send = (data) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...data }, '*');
          if (method === 'ui/notifications/initialized') {
            send({
              method: 'ui/notifications/tool-input',
              params: { arguments: { file: handle } }
            });
            return;
          }
          send({ id, result: await window.relay(method, params) });
        };
        frame.srcdoc = html;
      },
      { html: plugin.html, handle: file }
    );
  if (host) {
    await host.load(page, shell, attach);
  } else {
    await page.setContent(shell);
    await attach();
  }
  const ui = page.frames()[1];
  await ui.getByText('Ready', { exact: true }).waitFor();
  return ui;
}
