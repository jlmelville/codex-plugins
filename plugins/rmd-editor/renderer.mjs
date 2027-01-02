// The shell, Quarto and R must share a lifetime. Signalling the launcher alone
// can leave the renderer running after the tab reports a timeout.
import { spawn } from 'node:child_process';
import { once } from 'node:events';

export const maxBytes = 16 * 1024 * 1024;

function signalGroup(pid, signal) {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

export async function runPreview(
  command,
  args,
  expected,
  { env, timeout = 90000, limit = maxBytes }
) {
  // Resolve cwd afresh after a marketplace reinstall. Both supported hosts are POSIX.
  const child = spawn(command, args, { cwd: import.meta.dirname, env, detached: true });
  let failure, escalation;
  function stop(error) {
    if (failure) return;
    failure = error;
    signalGroup(child.pid, 'SIGTERM');
    escalation = setTimeout(() => signalGroup(child.pid, 'SIGKILL'), 1000);
  }
  function capture(stream) {
    const chunks = [];
    let size = 0;
    stream.on('data', (chunk) => {
      if (failure) return;
      size += chunk.length;
      if (size > limit)
        return stop(
          Object.assign(new Error('Render too large'), {
            code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
          })
        );
      chunks.push(chunk);
    });
    return () => Buffer.concat(chunks).toString('utf8');
  }

  const stdout = capture(child.stdout);
  const stderr = capture(child.stderr);
  const timer = setTimeout(
    () => stop(Object.assign(new Error('Render timed out'), { killed: true })),
    timeout
  );
  // cmp may detect a mismatch and close the pipe before a large write completes.
  child.stdin.on('error', (error) => {
    if (error.code !== 'EPIPE') stop(error);
  });
  child.stdin.end(expected);
  try {
    const [code] = await once(child, 'close');
    if (failure) throw failure;
    if (code !== 0) throw Object.assign(new Error('Render failed'), { code, stderr: stderr() });
    return stdout();
  } finally {
    clearTimeout(timer);
    clearTimeout(escalation);
    if (failure) signalGroup(child.pid, 'SIGKILL');
  }
}

// Both readers use stdin only. Plain documents use the Notebook Editor's
// CommonMark reader and fixed filter to display embedded HTML as text.
export function typeset(text, { document = false } = {}) {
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
  const reader = document
    ? ['--from=commonmark+tex_math_dollars+pipe_tables+strikeout', '--lua-filter', './literal.lua']
    : [
        '--from=markdown_strict-raw_html+tex_math_dollars+tex_math_single_backslash+pipe_tables' +
          '+fenced_code_blocks+backtick_code_blocks+strikeout+intraword_underscores+lists_without_preceding_blankline'
      ];
  return runPreview(
    'pandoc',
    ['--sandbox', ...reader, '--to=html5', '--mathml', '--wrap=none', '--no-highlight'],
    text,
    { env, timeout: 5000, limit: document ? maxBytes : 512 * 1024 }
  );
}
