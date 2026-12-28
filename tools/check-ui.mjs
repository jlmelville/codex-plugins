// Check the same single script and execution order the desktop sees. Track
// references resolved by ESLint, including closures, rather than guessing
// imports from identifier names. Vendor code is verified separately.
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { Linter } from 'eslint';
import globals from 'globals';
import stylelint from 'stylelint';
import { rules } from '../eslint.config.js';

const read = (file) => readFileSync(file, 'utf8');
const { plugins } = JSON.parse(read('.agents/plugins/marketplace.json'));
for (const name of ['host.js', 'review.js']) {
  assert.equal(
    read('plugins/notebook-editor/' + name),
    read('plugins/rmd-editor/' + name),
    name + ' copies differ'
  );
}
for (const { source } of plugins) check(source.path);

// Pandoc needs an HTML header fragment, so the math styles are inline.
const math = 'plugins/rmd-editor/math.html';
const [, code] = read(math).match(/^<style>([\s\S]+)<\/style>\s*$/);
const result = await stylelint.lint({ code, codeFilename: math + '.css', formatter: 'string' });
if (result.errored) {
  console.error(result.report);
  process.exitCode = 1;
}

function check(dir) {
  const page = read(dir + '/editor.html');
  const template = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.match(
    template,
    /^\s*'use strict';\s*\/\* vendor \*\/(?:\s*\/\* [a-z]+\.js \*\/)+\s*$/,
    dir + ' unexpected inline JavaScript'
  );
  assert.equal(page.match(/<script\b/g)?.length, 1, dir + ' script count');
  assert.match(page, /<style>\s*\/\* editor\.css \*\/\s*<\/style>/, dir + ' stylesheet');
  const files = [...template.matchAll(/\/\* ([a-z]+\.js) \*\//g)].map((m) => m[1]);
  assert.deepEqual(
    files.toSorted(),
    readdirSync(dir)
      .filter((f) => f.endsWith('.js'))
      .sort(),
    dir + ' script list'
  );
  const graph = new Map(files.map((f) => [f, new Set()]));
  const offsets = [];
  let lines = 0;
  const script = files
    .map((name) => {
      const text = read(dir + '/' + name);
      assert.doesNotMatch(text, /<\/script|<!--/i);
      offsets.push({ name, lines });
      lines += text.split('\n').length;
      return text;
    })
    .join('\n');
  const fileAt = (line) => offsets.findLast((o) => o.lines < line);
  const edges = {
    create(context) {
      return {
        'Program:exit'() {
          for (const variable of context.sourceCode.scopeManager.globalScope.variables) {
            if (!variable.defs.length) continue;
            const target = fileAt(variable.defs[0].name.loc.start.line).name;
            for (const ref of variable.references) {
              const from = fileAt(ref.identifier.loc.start.line).name;
              if (from !== target) graph.get(from).add(target);
            }
          }
        }
      };
    }
  };
  if (process.argv.includes('--metrics')) measure(dir, script, fileAt);
  const messages = new Linter().verify(script, {
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, cm: 'readonly' } },
    plugins: { local: { rules: { edges } } },
    rules: { ...rules, 'local/edges': 'error' }
  });
  for (const m of messages) {
    const f = fileAt(m.line);
    console.error(
      dir + '/' + f.name + ':' + (m.line - f.lines) + ':' + m.column,
      m.message,
      m.ruleId
    );
    process.exitCode = 1;
  }
  if (!messages.length) inspect(dir, graph);
}

function inspect(dir, graph) {
  const seen = new Set();
  function visit(name, path = []) {
    assert(!path.includes(name), 'Dependency cycle ' + [...path, name].join(' → '));
    if (seen.has(name)) return;
    seen.add(name);
    for (const other of graph.get(name)) visit(other, [...path, name]);
  }
  visit('app.js');
  assert.deepEqual(
    [...graph.keys()].filter((name) => !seen.has(name)),
    [],
    dir + ' unreferenced scripts'
  );
  console.log(
    dir,
    graph.size,
    'UI scripts, no cycles or unreachable scripts, largest fan-out',
    Math.max(...Array.from(graph.values(), (s) => s.size))
  );
}

// Ask the same rule used by lint for all scores, including small functions.
function measure(dir, script, fileAt) {
  const scores = new Linter()
    .verify(
      script,
      {
        languageOptions: { sourceType: 'script' },
        rules: { complexity: ['warn', 0] }
      },
      { allowInlineConfig: false }
    )
    .filter((m) => m.ruleId === 'complexity')
    .map((m) => {
      const file = fileAt(m.line);
      return {
        score: Number(m.message.match(/complexity of (\d+)/)[1]),
        name: file.name + ':' + (m.line - file.lines)
      };
    });
  scores.sort((a, b) => b.score - a.score);
  console.log(
    dir,
    scores.length,
    'functions. Highest cyclomatic complexity',
    scores
      .slice(0, 3)
      .map((row) => row.name + ' (' + row.score + ')')
      .join(', ')
  );
}
