import { once } from 'node:events';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open, startServer } from './desktop.mjs';
import { browserPage, fixture } from './fixtures.mjs';

// A browser refresh remounts the real UI on the same scratch file.
// Playwright serves this one address in memory. No server listens on a port.
const host = {
  url: 'https://editor.invalid/',
  async load(page, shell, attach) {
    await page.route(this.url, (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en"><meta charset="utf-8">
          <title>Editor trial · Temporary copy</title>
          <link rel="icon" href="data:,">
          <style>
            body{display:grid;grid-template-rows:minmax(0,1fr) auto;height:100dvh}
            footer{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;padding:6px 12px;
              background:#f1f4f7;color:#344054;font:13px system-ui}
            button{font:inherit;color:inherit;border:1px solid #98a2b3;border-radius:6px;
              padding:4px 9px;background:white;cursor:pointer}
            small{margin-left:auto;font-size:12px}
          </style>
          ${shell}
          <footer>
            <button type="button">Add external edit</button>
            <span role="status"></span>
            <small>Temporary copy · Closing this tab deletes it</small>
          </footer>
        </html>`
      })
    );
    page.on('domcontentloaded', () => {
      if (page.url() === this.url)
        attach()
          .then(() => page.evaluate(bindTrialButton))
          .catch((error) => {
            if (!page.isClosed()) console.error(error);
          });
    });
    await page.goto(this.url);
  }
};

function bindTrialButton() {
  const button = document.querySelector('footer button');
  button.onclick = async () => {
    const number = await window.appendExample();
    document.querySelector('footer span').textContent = number
      ? 'Edit ' + number + ' on disk · Choose Reload & review'
      : 'Could not add the example paragraph. No edit confirmed.';
    // Return shortcuts to the editor after a simulated edit outside the frame.
    if (document.activeElement === button) document.querySelector('iframe').focus();
  };
}

// Use an actual paragraph inside the example's main element. Preserve
// everything around it, including the line endings of the saved source.
function addParagraph(path, text) {
  const html = readFileSync(path, 'utf8');
  const end = html.lastIndexOf('</main>');
  if (end < 0) return false;
  const newline = html.includes('\r\n') ? '\r\n' : '\n';
  const paragraph = '  <p>' + text + '</p>' + newline + '    ';
  writeFileSync(path, html.slice(0, end) + paragraph + html.slice(end));
  return true;
}

const examples = {
  md: { ext: 'md', name: 'rmd-editor', title: 'Markdown' },
  rmd: { ext: 'Rmd', name: 'rmd-editor', title: 'R Markdown' },
  html: { ext: 'html', name: 'web-editor', title: 'HTML' },
  notebook: { ext: 'ipynb', name: 'notebook-editor', title: 'notebook' }
};

// A second writer goes through the same Markdown-only patcher. Neither
// browser frame supplies a cell, path or replacement text to this binding.
async function addNotebookParagraph(writer, text) {
  const result = await writer.call({ name: 'read_notebook_cells', arguments: {} });
  const latest = result._meta;
  const cell = latest?.cells.find((item) => item.id === 'spacing' && item.editable);
  if (!cell) return false;
  const saved = await writer.call({
    name: 'save_notebook_markdown',
    arguments: {
      revision: latest.revision,
      edits: [{ index: cell.index, text: cell.text + '\n\n' + text }]
    }
  });
  return !!saved._meta?.revision;
}

export async function trial(t, { visible = false, format = 'rmd' } = {}) {
  const example = examples[format];
  const { path } = fixture(t, example.ext);
  const { page, requests, errors } = await browserPage(t, { visible });
  // The outer trial page can append only a fixed example to its own temporary file.
  const writer = format === 'notebook' ? await startServer(t, example.name, path) : null;
  let number = 0;
  await page.exposeBinding('appendExample', async ({ frame }) => {
    if (frame !== page.mainFrame() || frame.url() !== host.url) throw new Error('Outside trial');
    const text = 'External edit ' + (number + 1) + ' from the standalone trial.';
    if (writer) {
      if (!(await addNotebookParagraph(writer, text))) return null;
    } else if (format === 'html') {
      if (!addParagraph(path, text)) return null;
    } else appendFileSync(path, '\n' + text + '\n');
    return ++number;
  });
  // Interactive R Markdown trials always use Quarto. Headless trials follow TEST_QUARTO.
  const options = visible ? { host, quarto: true } : { host };
  const dataDir = mkdtempSync(join(tmpdir(), 'trial-place-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const ui = await open(t, page, example.name, path, { ...options, dataDir });
  return { page, ui, path, requests, errors };
}

if (import.meta.main) {
  const format = process.argv[2] ?? 'rmd';
  if (process.argv.length > 3 || !Object.hasOwn(examples, format)) {
    throw new Error('Usage: npm run try:editor -- md|rmd|html|notebook');
  }
  await using cleanup = new AsyncDisposableStack();
  const { page, path } = await trial(
    { after: (fn) => cleanup.defer(fn) },
    { format, visible: true }
  );
  console.log('Temporary ' + examples[format].title + ' copy (deleted on close):', path);
  await page.bringToFront();
  if (!page.isClosed()) await once(page, 'close');
}
