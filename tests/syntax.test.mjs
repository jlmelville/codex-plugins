import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

function loadSyntax(editor) {
  const read = (file) => readFileSync('plugins/' + editor + '/' + file, 'utf8');
  return runInNewContext(
    [read('vendor/codemirror.js'), read('syntax.js'), '({ cm, rmdSyntax })'].join('\n')
  );
}
const { cm, rmdSyntax } = loadSyntax('rmd-editor');
const source = (doc) => cm.state.EditorState.create({ doc, extensions: rmdSyntax.source });

function tokens(state, runtime = cm) {
  const tree = runtime.language.ensureSyntaxTree(state, state.doc.length, 1000);
  const result = [];
  runtime.highlight.highlightTree(
    tree,
    { style: (tags) => runtime.language.highlightingFor(state, tags) },
    (from, to, cls) => result.push([state.sliceDoc(from, to), cls])
  );
  return (text, style) =>
    result.some(([value, cls]) => value.includes(text) && cls.split(' ').includes('tok-' + style));
}

test('Markdown and YAML enclose R chunks, inline R and literal code', () => {
  const has = tokens(
    source(
      [
        '---',
        'title: "A title"',
        '---',
        '',
        '## Heading',
        '',
        '*one* **two** [see](here)',
        'Use `r sqrt(df$x)` and `$plain$`.',
        '',
        '```{r setup, echo=FALSE}',
        'if (ok) f("$text$", 42) # note',
        '```',
        '',
        '```python',
        'print("$raw$")',
        '```',
        '',
        '<!-- hidden -->'
      ].join('\n')
    )
  );
  for (const [text, style] of [
    ['A title', 'string'],
    ['Heading', 'heading'],
    ['one', 'emphasis'],
    ['two', 'strong'],
    ['here', 'url'],
    ['sqrt', 'function'],
    ['$', 'operator'],
    ['$plain$', 'code'],
    ['if', 'keyword'],
    ['f', 'function'],
    ['$text$', 'string'],
    ['42', 'value'],
    ['# note', 'comment'],
    ['$raw$', 'code'],
    ['hidden', 'comment']
  ])
    assert.ok(has(text, style), text);
});

test('math survives Markdown list markers and keeps prices and escaped dollars literal', () => {
  const has = tokens(
    source(
      [
        'From $10 to $20 and \\$5. Try $\\theta_t^2$ or $$x + 3$$.',
        '',
        '$$',
        '\\begin{aligned}',
        'v &= a^2',
        '- \\mu v',
        '+ b',
        '\\end{aligned}',
        '$$'
      ].join('\n')
    )
  );
  for (const n of ['10', '20', '5']) assert.equal(has(n, 'value'), false);
  for (const name of ['theta', 'mu', 'begin', 'end']) assert.ok(has('\\' + name, 'function'));
  for (const op of ['-', '+', '^', '_']) assert.ok(has(op, 'operator'));
  assert.ok(has('3', 'value'));
});

test('changing the language of a fence updates highlighting without changing its body', () => {
  const state = source('```text\nprint(123)\n```');
  assert.ok(tokens(state)('print', 'code'));
  const next = state.update({ changes: { from: 3, to: 7, insert: '{r}' } }).state;
  assert.ok(tokens(next)('print', 'function'));
  assert.equal(next.doc.line(2).text, state.doc.line(2).text);
});

test('Rewrite uses the enclosing block but decorates only the editable part, even after edits', () => {
  const doc = source('A **bold** $\\theta_t$.\n\n```{r}\nsqrt("hello")\n```').doc;
  for (const [seed, replacement, style] of [
    ['bold', 'important', 'strong'],
    ['theta', 'beta', 'function'],
    ['sqrt', 'log', 'function'],
    ['hello', 'goodbye', 'string']
  ]) {
    const from = doc.toString().indexOf(seed);
    let state = cm.state.EditorState.create({
      doc: seed,
      extensions: rmdSyntax.fragment(doc, from, from + seed.length)
    });
    for (const word of [seed, '', replacement]) {
      state = state.update({ changes: { from: 0, to: state.doc.length, insert: word } }).state;
      assert.equal(state.doc.toString(), word);
      const marks = state.facet(cm.view.EditorView.decorations)[0];
      const ranges = [];
      marks.between(0, word.length, (a, b, mark) => {
        ranges.push([a, b, mark.spec.class]);
      });
      assert.deepEqual(ranges, word ? [[0, word.length, 'tok-' + style]] : []);
    }
  }
});

test('Notebook Editor highlights Python in fenced Markdown and partial rewrites', () => {
  const { cm: runtime, rmdSyntax: syntax } = loadSyntax('notebook-editor');
  const doc = '```python\nif x:\n    print("hello")\n```';
  const state = runtime.state.EditorState.create({ doc, extensions: syntax.source });
  const has = tokens(state, runtime);
  assert.ok(has('if', 'keyword'));
  assert.ok(has('hello', 'string'));
  const from = doc.indexOf('hello');
  const rewrite = runtime.state.EditorState.create({
    doc: 'world',
    extensions: syntax.fragment(state.doc, from, from + 5)
  });
  const marks = rewrite.facet(runtime.view.EditorView.decorations)[0];
  assert.equal(marks.iter().value.spec.class, 'tok-string');
});
