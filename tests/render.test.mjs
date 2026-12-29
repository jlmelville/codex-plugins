import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runPreview } from '../plugins/rmd-editor/renderer.mjs';

// Exercise the real staging and cleanup script with inert renderer stand-ins.
// Never invoke an installed copy of Quarto or R, even on a developer's Mac.
function fixture(t, renderer) {
  const dir = mkdtempSync(join(tmpdir(), 'preview-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'some article.Rmd');
  const expected = '\ufeffA π paragraph\r\n';
  writeFileSync(path, expected);
  writeFileSync(join(dir, 'uname'), '#!/bin/sh\necho Linux\n', { mode: 0o755 });
  writeFileSync(join(dir, 'quarto'), '#!/bin/sh\nset -eu\n' + renderer, { mode: 0o755 });
  const env = { HOME: dir, PATH: dir + ':/usr/bin:/bin', TMPDIR: dir };
  const run = (text, options) =>
    runPreview('/bin/sh', ['./preview.sh', path], text, { env, ...options });
  const clean = () => assert.ok(!readdirSync(dir).some((n) => n.startsWith('rmd-preview.')));
  return { dir, run, expected, clean };
}

test('only a matching staged copy can reach the renderer', async (t) => {
  const { run, dir, expected, clean } = fixture(t, 'touch "$TMPDIR/ran"\ncat "$2"');
  await assert.rejects(run('Other text'), { code: 42 });
  assert.ok(!existsSync(join(dir, 'ran')));
  clean();
  assert.equal(await run(expected), expected);
  clean();
});

test('timeout terminates the renderer and cleans its temporary source', async (t) => {
  const { run, dir, expected, clean } = fixture(
    t,
    'trap \'touch "$TMPDIR/stopped"; exit 1\' TERM\nsleep 8'
  );
  await assert.rejects(run(expected, { timeout: 1500 }), { killed: true });
  assert.ok(existsSync(join(dir, 'stopped')));
  clean();
});

test('excess output terminates the renderer and cleans up', async (t) => {
  const { run, expected, clean } = fixture(t, 'echo too-much-output\nsleep 8');
  await assert.rejects(run(expected, { limit: 8 }), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
  clean();
});

test(
  'a renderer that ignores termination cannot hold the preview open',
  { timeout: 8000 },
  async (t) => {
    const { run, expected, clean } = fixture(t, 'trap "" TERM\necho too-much-output\nsleep 15');
    await assert.rejects(run(expected, { limit: 8 }), {
      code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    });
    clean();
  }
);
