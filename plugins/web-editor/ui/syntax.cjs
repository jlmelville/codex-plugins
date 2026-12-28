const { LRLanguage, syntaxHighlighting } = require('@codemirror/language');
const { tagHighlighter, highlightTree, tags: t } = require('@lezer/highlight');
const { parser } = require('@lezer/html');
const { EditorView, Decoration, keymap } = require('@codemirror/view');
const { history, historyKeymap, standardKeymap } = require('@codemirror/commands');

const language = LRLanguage.define({ parser });
const highlighter = tagHighlighter([
  { tag: t.tagName, class: 'tok-tag' },
  { tag: t.attributeName, class: 'tok-attr' },
  { tag: t.attributeValue, class: 'tok-value' },
  { tag: [t.angleBracket, t.definitionOperator, t.documentMeta], class: 'tok-mark' },
  { tag: t.comment, class: 'tok-comment' },
  { tag: t.character, class: 'tok-entity' }
]);
function editing(label) {
  return [
    EditorView.contentAttributes.of({
      'aria-label': label,
      tabindex: '0',
      spellcheck: 'false',
      autocorrect: 'off',
      autocapitalize: 'off',
      autocomplete: 'off'
    }),
    EditorView.lineWrapping,
    history(),
    keymap.of([...historyKeymap, ...standardKeymap])
  ];
}
// Keep wrapped prose aligned with the first non-space character. The
// indentation is purely visual, so edits and diffs see the original bytes.
const wrapping = EditorView.decorations.compute(['doc'], (state) => {
  const lines = [];
  const iter = state.doc.iterLines();
  let start = 0;
  while (!iter.next().done) {
    const count = Math.min(12, iter.value.search(/\S/));
    if (count > 0) {
      const style = '--indent:' + count + 'ch';
      lines.push(Decoration.line({ attributes: { style }, class: 'indented' }).range(start));
    }
    start += iter.value.length + 1;
  }
  return Decoration.set(lines);
});
// A rewrite may start inside a quoted attribute. Parse surrounding source
// but expose only the editable span to CodeMirror and the Undo history.
function fragment(doc, from, to) {
  const before = doc.sliceString(0, from),
    after = doc.sliceString(to);
  return EditorView.decorations.compute(['doc'], (state) => {
    const marks = [];
    highlightTree(
      parser.parse(before + state.doc + after),
      highlighter,
      (a, b, cls) => {
        marks.push(Decoration.mark({ class: cls }).range(a - from, b - from));
      },
      from,
      from + state.doc.length
    );
    return Decoration.set(marks);
  });
}
module.exports = {
  editing,
  fragment,
  source: [language, wrapping, syntaxHighlighting(highlighter)]
};
