import { strict as assert } from 'node:assert';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { Script } from 'node:vm';

const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const catalog = json('.agents/plugins/marketplace.json');
const entry = catalog.plugins.find((plugin) => plugin.name === 'rmd-editor');
const root = resolve(entry.source.path);
const manifest = json(resolve(root, 'plugin.json'));
const server = json(resolve(root, 'mcp.json')).mcpServers[entry.name];

// Exercise the command Codex will launch, including the platform and Node flags.
function request(method, params = {}) {
  const result = spawnSync(server.command, server.args, {
    cwd: root,
    env: { ...process.env, ...server.env, PLUGIN_ROOT: root, PLUGIN_DATA: '' },
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n',
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 3 * 1024 * 1024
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
  const open = tools.find((candidate) => candidate.name === 'open_rmd');
  assert.equal(open.title, 'R Markdown Editor');
  assert.deepEqual(open._meta['openai/ui'].entrypoints, [
    { type: 'file', extensions: ['.rmd', '.md', '.markdown'] }
  ]);
  const uri = open._meta.ui.resourceUri;
  const [page] = request('resources/read', { uri }).contents;
  assert.equal(page.uri, uri);
  assert.deepEqual(page._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  const script = page.text.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.ok(script.includes("version: '" + manifest.version + "'"));
  assert.ok(script.includes(readFileSync(resolve(root, 'vendor/codemirror.js'), 'utf8')));
  assert.ok(script.includes(readFileSync(resolve(root, 'syntax.js'), 'utf8')));
  assert.ok(script.includes(readFileSync(resolve(root, 'review.js'), 'utf8')));
  assert.ok(script.includes(readFileSync(resolve(root, 'find.js'), 'utf8')));
  assert.doesNotMatch(page.text, /<script[^>]+src=/i);
  assert.doesNotMatch(page.text, /<form\b/i);
  new Script(script);
});

test('Ctrl+Home and movement along the first line keep the opening paragraph in view', () => {
  // CodeMirror can leave 14px of its 16px top padding scrolled away after
  // Ctrl+Home. Exercise the actual follow handler with a plot below the intro.
  const follow = new Script(
    readFileSync(resolve(root, 'mapping.js'), 'utf8') + '\nscrollPreview'
  ).runInNewContext();
  const view = {
    clientHeight: 660,
    scrollTo({ top }) {
      this.scrollTop = Math.max(0, top);
    }
  };
  const editor = {
    scrollDOM: { scrollTop: 14, clientHeight: 700 },
    documentPadding: { top: 16 },
    documentTop: 57,
    coordsAtPos: () => ({ top: 60 }),
    state: { selection: { main: { head: 0 } } }
  };
  // The jump triggers a scroll. A subsequent arrow key moves just the caret.
  for (const useCaret of [false, true]) {
    view.scrollTop = 3400;
    editor.state.selection.main.head = useCaret ? 1 : 0;
    follow(
      editor,
      view,
      [
        [0, 0],
        [300, 720],
        [4000, 4100]
      ],
      useCaret,
      false
    );
    assert.equal(view.scrollTop, 0, useCaret ? 'first-line caret' : 'Ctrl+Home scroll');
  }
});

test('preview only accepts a desktop-supplied absolute R Markdown path', () => {
  const tool = request('tools/list').tools.find((candidate) => candidate.name === 'preview_rmd');
  assert.deepEqual(tool._meta.ui.visibility, ['app']);
  for (const [path, args] of [
    [undefined, { expected: 'text' }],
    ['relative.Rmd', { expected: 'text' }],
    ['/tmp/file.txt', { expected: 'text' }],
    ['/tmp/NEWS.md', { expected: 'text' }],
    ['/tmp/file.MARKDOWN', { expected: 'text' }],
    ['/tmp/file.Rmd', {}],
    ['/tmp/file.Rmd', { expected: 5 }],
    ['/tmp/file.Rmd', { expected: 'x', path: '/tmp/other.Rmd' }]
  ]) {
    const result = request('tools/call', {
      name: tool.name,
      arguments: args,
      _meta: { 'openai/resource': { path } }
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Reopen a local \.Rmd/);
  }
});

test('an open editor finds the new preview script after Codex replaces its directory', async (t) => {
  const dir = mkdtempSync(resolve(tmpdir(), 'rmd-editor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const install = resolve(dir, 'plugin');
  cpSync(root, install, { recursive: true });
  // Give each copy of preview.sh a distinct marker. The probe reads it with
  // a real child process, even on runners that cannot create network namespaces.
  const script = resolve(install, 'preview.sh');
  writeFileSync(script, '<html>original</html>');
  cpSync(new URL('./preview-probe.mjs', import.meta.url), resolve(install, 'probe.mjs'));
  const child = spawn(server.command, server.args, {
    cwd: install,
    env: {
      ...process.env,
      ...server.env,
      PLUGIN_ROOT: install,
      PLUGIN_DATA: '',
      NODE_OPTIONS: '--allow-fs-read=./probe.mjs --import=./probe.mjs'
    },
    timeout: 15000
  });
  t.after(() => child.kill());
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function preview(id, tooLarge = false) {
    const params = {
      name: 'preview_rmd',
      arguments: { expected: 'saved text' },
      _meta: { 'openai/resource': { path: resolve(dir, 'missing.Rmd') } }
    };
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }) + '\n');
    const { value } = await replies.next();
    assert.ok(value, 'The preview server exited without a reply');
    const { result } = JSON.parse(value);
    if (tooLarge) {
      assert.equal(result.isError, true);
      return result.content[0].text;
    }
    assert.ok(!result.isError, result.content[0]?.text);
    return result._meta.html;
  }

  assert.equal(await preview(1), '<html>original</html>');
  rmSync(install, { recursive: true });
  cpSync(root, install, { recursive: true });
  writeFileSync(script, '<html>replacement</html>');
  assert.equal(await preview(2), '<html>replacement</html>');
  // Fits the output buffer, but quoting it in JSON would exceed 16 MiB.
  writeFileSync(script, '<html>' + '"'.repeat(9 * 1024 * 1024));
  assert.match(await preview(3, true), /encoded response exceeded/);
});

test('review reads only the selected file from HEAD and leaves staged and local edits alone', (t) => {
  const tool = request('tools/list').tools.find((candidate) => candidate.name === 'review_rmd');
  assert.deepEqual(tool._meta.ui.visibility, ['app']);
  const dir = mkdtempSync(resolve(tmpdir(), 'rmd-git-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        ...args
      ],
      { cwd: dir, encoding: 'utf8' }
    ).trim();
  git('init', '-q');
  const sub = resolve(dir, 'some folder');
  mkdirSync(sub);
  const path = resolve(sub, '-one $article.Rmd');
  const call = (file, args = {}) =>
    request('tools/call', {
      name: tool.name,
      arguments: args,
      _meta: { 'openai/resource': { path: file } }
    });
  writeFileSync(path, 'Old text.\n');
  git('add', '--', path);
  git('commit', '-qm', 'Initial');
  writeFileSync(path, 'Staged.');
  git('add', '--', path);
  writeFileSync(path, 'New draft.');
  const index = git('write-tree');
  const result = call(path);
  assert.deepEqual(result.content, []);
  assert.deepEqual(result._meta, { original: 'Old text.\n', revision: git('rev-parse', 'HEAD') });
  assert.equal(readFileSync(path, 'utf8'), 'New draft.');
  assert.equal(git('write-tree'), index);
  assert.equal(call(path, { ref: 'HEAD' }).isError, true);
  assert.equal(call(path, { path }).isError, true);
  assert.equal(call('relative.Rmd').isError, true);
  assert.equal(call(resolve(sub, 'missing.Rmd')).isError, true);
  assert.equal(call(resolve(sub, 'secret.txt')).isError, true);
});
