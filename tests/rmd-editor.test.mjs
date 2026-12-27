import { strict as assert } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { Script } from 'node:vm';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
const catalog = json('.agents/plugins/marketplace.json');
const entry = catalog.plugins.find(plugin => plugin.name === 'rmd-editor');
const root = entry.source.path;
const manifest = json(resolve(root, '.codex-plugin/plugin.json'));
const server = json(resolve(root, manifest.mcpServers)).mcpServers[entry.name];

// Exercise the command Codex will launch, including the platform and Node flags.
function request(method, params = {}) {
  const result = spawnSync(server.command, server.args, {
    cwd: resolve(root, server.cwd),
    env: { ...process.env, ...server.env },
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n',
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout);
  assert.equal(response.error, undefined);
  return response.result;
}

test('the marketplace starts the editor and serves the file entrypoint', () => {
  assert.equal(catalog.name, 'james-plugins');
  assert.equal(manifest.name, entry.name);
  const { serverInfo } = request('initialize', { protocolVersion: '2025-11-25' });
  assert.deepEqual(serverInfo, { name: entry.name, version: manifest.version });
  const { tools } = request('tools/list');
  const open = tools.find(tool => tool.name === 'open_rmd');
  assert.deepEqual(open._meta['openai/ui'].entrypoints, [{ type: 'file', extensions: ['.rmd'] }]);
  const uri = open._meta.ui.resourceUri;
  const [page] = request('resources/read', { uri }).contents;
  assert.equal(page.uri, uri);
  assert.deepEqual(page._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  const script = page.text.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.ok(script.includes("version: '" + manifest.version + "'"));
  new Script(script);
});

test('preview only accepts a desktop-supplied absolute R Markdown path', () => {
  const tool = request('tools/list').tools.find(tool => tool.name === 'preview_rmd');
  assert.deepEqual(tool._meta.ui.visibility, ['app']);
  for (const [path, args] of [
    [undefined, {}], ['relative.Rmd', {}], ['/tmp/file.txt', {}],
    ['/tmp/file.Rmd', { path: '/tmp/other.Rmd' }],
  ]) {
    const result = request('tools/call', {
      name: tool.name, arguments: args, _meta: { 'openai/resource': { path } },
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Reopen a local \.Rmd/);
  }
});

test('an open editor can launch preview after Codex replaces its directory', async t => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rmd-editor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const install = resolve(dir, 'plugin');
  cpSync(root, install, { recursive: true });
  const child = spawn(server.command, server.args, {
    cwd: resolve(install, server.cwd),
    env: { ...process.env, ...server.env },
    timeout: 5000,
  });
  t.after(() => child.kill());
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function preview(id) {
    // A missing input reaches preview.sh without requiring R or Quarto.
    const params = {
      name: 'preview_rmd', arguments: {},
      _meta: { 'openai/resource': { path: resolve(dir, 'missing.Rmd') } },
    };
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }) + '\n');
    const { value } = await replies.next();
    return JSON.parse(value).result.content[0].text;
  }

  const first = await preview(1);
  // Some Linux CI runners block network namespaces.
  if (first.startsWith('WSL preview needs') && first.includes('unshare:')) return t.skip(first);
  assert.match(first, /Select an existing local R Markdown file/);
  rmSync(install, { recursive: true });
  cpSync(root, install, { recursive: true });
  assert.equal(await preview(2), first);
});
