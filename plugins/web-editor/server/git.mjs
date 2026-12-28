import { execFile } from 'node:child_process';
import { basename, dirname } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);
export async function committed(path) {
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
    return { original, revision };
  } catch {
    return {};
  }
}
