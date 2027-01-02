// Check the same single script and execution order the desktop sees. Track
// references resolved by ESLint, including closures, rather than guessing
// imports from identifier names. Vendor code is verified separately.
import { strict as assert } from 'node:assert';
import { copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { ESLint, Linter } from 'eslint';
import globals from 'globals';
import stylelint from 'stylelint';
import { rules } from '../eslint.config.js';

const read = (file) => readFileSync(file, 'utf8');
const { plugins } = JSON.parse(read('.agents/plugins/marketplace.json'));
for (const [target, name] of [
  ['notebook-editor', 'changes.js'],
  ['notebook-editor', 'find.js'],
  ['notebook-editor', 'passages.js'],
  ['notebook-editor', 'host.js'],
  ['notebook-editor', 'replace.js'],
  ['notebook-editor', 'locations.js'],
  ['notebook-editor', 'markdown.js'],
  ['notebook-editor', 'literal.lua'],
  ['notebook-editor', 'panes.js'],
  ['notebook-editor', 'panes.css'],
  ['notebook-editor', 'place.js'],
  ['notebook-editor', 'review.js'],
  ['web-editor/shared', 'disk.js'],
  ['web-editor/shared', 'changes.js'],
  ['web-editor/shared', 'find.js'],
  ['web-editor/shared', 'passages.js'],
  ['web-editor/shared', 'locations.js'],
  ['web-editor/shared', 'outline.js'],
  ['web-editor/shared', 'panes.js'],
  ['web-editor/shared', 'panes.css'],
  ['web-editor/shared', 'place.js'],
  ['web-editor/shared', 'place.mjs'],
  ['web-editor/shared', 'replace.js'],
  ['web-editor/shared', 'review.js']
]) {
  const source = 'plugins/rmd-editor/' + name;
  const copy = 'plugins/' + target + '/' + name;
  if (process.argv.includes('--sync')) {
    copyFileSync(source, copy);
    console.log('Copied', copy);
  }
  assert.equal(
    read(copy),
    read(source),
    copy + ' differs from ' + source + '. Run npm run sync:shared.'
  );
}
for (const { name, source } of plugins) {
  if (name === 'web-editor') await checkModules(source.path);
  else check(source.path);
}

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
  assert.match(
    page,
    /<style>\s*\/\* editor\.css \*\/\s*\/\* panes\.css \*\/\s*<\/style>/,
    dir + ' stylesheets'
  );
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

// The web editor has explicit imports in its server and a static CommonJS
// registry in the browser. Follow the two entry points and shared protocol.
async function checkModules(dir) {
  const graph = new Map();
  const edges = {
    create(context) {
      const file = relative(dir, context.filename);
      const deps = new Set();
      graph.set(file, deps);
      function add(name) {
        if (name === 'protocol') deps.add('protocol.cjs');
        if (name?.startsWith('.'))
          deps.add(relative(dir, resolve(dirname(context.filename), name)));
      }
      return {
        ImportDeclaration(node) {
          add(node.source.value);
        },
        CallExpression(node) {
          if (
            node.callee.name === 'require' ||
            (file === 'ui/boot.js' && node.callee.name === 'load')
          )
            add(node.arguments[0]?.value);
        }
      };
    }
  };
  const audit = new ESLint({
    overrideConfig: {
      plugins: { local: { rules: { edges } } },
      rules: { 'local/edges': 'error', complexity: ['warn', 0] }
    }
  });
  const results = await audit.lintFiles([
    dir + '/ui',
    dir + '/server',
    dir + '/shared/place.mjs',
    dir + '/protocol.cjs'
  ]);
  if (process.argv.includes('--metrics')) {
    printScores(
      dir,
      results.flatMap(({ filePath, messages }) =>
        complexityScores(messages, (line) => relative(dir, filePath) + ':' + line)
      )
    );
  }
  inspect(dir, graph, ['server/main.mjs', 'ui/boot.js']);
}

function inspect(dir, graph, roots = ['app.js']) {
  const seen = new Set();
  function visit(name, path = []) {
    assert(!path.includes(name), 'Dependency cycle ' + [...path, name].join(' → '));
    if (seen.has(name)) return;
    assert(graph.has(name), 'Missing dependency ' + name);
    seen.add(name);
    for (const other of graph.get(name)) visit(other, [...path, name]);
  }
  for (const root of roots) visit(root);
  assert.deepEqual(
    [...graph.keys()].filter((name) => !seen.has(name)),
    [],
    dir + ' unreferenced scripts'
  );
  console.log(
    dir,
    graph.size,
    'scripts, no cycles or unreachable scripts, largest fan-out',
    Math.max(...Array.from(graph.values(), (s) => s.size))
  );
}

// Ask the same rule used by lint for all scores, including small functions.
function measure(dir, script, fileAt) {
  const messages = new Linter().verify(
    script,
    {
      languageOptions: { sourceType: 'script' },
      rules: { complexity: ['warn', 0] }
    },
    { allowInlineConfig: false }
  );
  printScores(
    dir,
    complexityScores(messages, (line) => {
      const file = fileAt(line);
      return file.name + ':' + (line - file.lines);
    })
  );
}

function complexityScores(messages, location) {
  return messages
    .filter((m) => m.ruleId === 'complexity')
    .map((m) => ({
      score: Number(m.message.match(/complexity of (\d+)/)[1]),
      name: location(m.line)
    }));
}

function printScores(dir, scores) {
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
