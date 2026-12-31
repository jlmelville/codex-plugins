// Parse Markdown first so code spans, escapes and non-R fences keep their meaning.
const rmdSyntax = (() => {
  const { StreamLanguage, Language, defineLanguageFacet, languageDataProp, syntaxHighlighting } =
    cm.language;
  const { tags: t, tagHighlighter, highlightTree } = cm.highlight;
  const { Decoration, EditorView } = cm.view;
  const highlighter = tagHighlighter([
    { tag: t.heading, class: 'tok-heading' },
    { tag: t.strong, class: 'tok-strong' },
    { tag: t.emphasis, class: 'tok-emphasis' },
    { tag: t.strikethrough, class: 'tok-strike' },
    { tag: t.link, class: 'tok-link' },
    { tag: t.url, class: 'tok-url' },
    { tag: [t.processingInstruction, t.contentSeparator, t.quote], class: 'tok-mark' },
    { tag: t.monospace, class: 'tok-code' },
    { tag: t.comment, class: 'tok-comment' },
    { tag: [t.labelName, t.keyword], class: 'tok-keyword' },
    {
      tag: [t.function(t.variableName), t.standard(t.variableName), t.tagName],
      class: 'tok-function'
    },
    { tag: [t.variableName, t.propertyName], class: 'tok-name' },
    { tag: t.string, class: 'tok-string' },
    { tag: [t.number, t.atom, t.bool], class: 'tok-value' },
    { tag: [t.operator, t.bracket], class: 'tok-operator' }
  ]);

  const r = StreamLanguage.define({
    ...cm.r,
    token(stream, state) {
      const type = cm.r.token(stream, state);
      return type === 'variable' && stream.match(/^\s*\(/, false) ? 'variableName.function' : type;
    }
  }).parser;
  const tex = StreamLanguage.define({
    ...cm.math,
    blankLine() {}, // Stay in math mode across a line break after the opening delimiter.
    token(stream, state) {
      const type = cm.math.token(stream, state);
      return /^[+\-*/=<>^_&]$/.test(stream.current()) ? 'operator' : type;
    }
  }).parser;
  const yaml = StreamLanguage.define(cm.yaml).parser;

  function validCloser(cx, i) {
    return !/\s/.test(cx.slice(i - 1, i)) && !/\d/.test(cx.slice(i + 1, i + 2));
  }
  function closingDollar(cx, i, start, display) {
    if (cx.char(i) !== 36 || i === start) return false;
    return !display || cx.char(i + 1) === 36;
  }
  function math(cx, next, pos) {
    if (next !== 36) return -1;
    const display = cx.char(pos + 1) === 36;
    const width = display ? 2 : 1,
      start = pos + width;
    // Pandoc's single-dollar rules exclude spaces inside the delimiters and
    // digits directly after the closing dollar (e.g. "$10 to $20").
    if (!display && /\s/.test(cx.slice(start, start + 1))) return -1;
    for (let i = start; i < cx.end; i++) {
      if (cx.char(i) === 92) {
        i++;
        continue;
      }
      if (!closingDollar(cx, i, start, display)) continue;
      if (!display && !validCloser(cx, i)) return -1;
      const end = i + width;
      return cx.addElement(
        cx.elt('Math', pos, end, [
          cx.elt('MathMark', pos, start),
          cx.elt('MathText', start, i),
          cx.elt('MathMark', i, end)
        ])
      );
    }
    return -1;
  }

  const data = defineLanguageFacet();
  const markdown = cm.markdown.parser.configure([
    cm.markdown.Strikethrough,
    cm.markdown.Table,
    {
      props: [languageDataProp.add({ Document: data })],
      defineNodes: [
        'Math',
        'MathText',
        { name: 'MathMark', style: t.processingInstruction },
        { name: 'DisplayMath', block: true },
        { name: 'FrontMatter', block: true }
      ],
      parseInline: [{ name: 'Math', parse: math }],
      parseBlock: [
        {
          // In display equations a leading + or - is an operator, not a list item.
          name: 'DisplayMath',
          parse(cx, line) {
            const delimiter = /^\s*\$\$\s*$/;
            if (!delimiter.test(line.text)) return false;
            const from = cx.lineStart,
              start = from + line.text.length;
            const nodes = [cx.elt('MathMark', from, start)];
            while (cx.nextLine() && line.text.trim() && !delimiter.test(line.text)) {
              /* Scan the equation body. */
            }
            const end = cx.prevLineEnd();
            if (end > start + 1) nodes.push(cx.elt('MathText', start + 1, end));
            if (delimiter.test(line.text)) {
              nodes.push(cx.elt('MathMark', cx.lineStart, cx.lineStart + line.text.length));
              cx.nextLine();
            }
            cx.addElement(cx.elt('DisplayMath', from, cx.prevLineEnd(), nodes));
            return true;
          }
        },
        {
          name: 'FrontMatter',
          before: 'HorizontalRule',
          parse(cx, line) {
            if (cx.lineStart || !/^---\s*$/.test(line.text) || !cx.peekLine().trim()) return false;
            while (cx.nextLine()) {
              if (/^(?:---|\.\.\.)\s*$/.test(line.text)) {
                cx.nextLine();
                break;
              }
            }
            cx.addElement(cx.elt('FrontMatter', 0, cx.prevLineEnd()));
            return true;
          }
        }
      ]
    }
  ]);
  const isRChunk = (info) => /^\{\s*r(?=[\s,}])/i.test(info);
  // knitr accepts both "r " and "r#". Uppercase commands like R CMD are literal.
  const inlineRPrefix = (text) => /^(?:r[\s#]|\{r\})/.exec(text)?.[0].length ?? 0;
  const documentParser = markdown.configure({
    wrap: cm.common.parseMixed((node, input) => {
      if (node.name === 'FrontMatter') return { parser: yaml };
      if (node.name === 'MathText') return { parser: tex };
      if (node.name === 'FencedCode') {
        const info = node.node.getChild('CodeInfo');
        const header = info ? input.read(info.from, info.to).trim() : '';
        if (isRChunk(header) || /^r$/i.test(header)) {
          return { parser: r, overlay: (child) => child.name === 'CodeText', bracketed: true };
        }
      }
      if (node.name === 'InlineCode') {
        const from = node.node.firstChild.to,
          to = node.node.lastChild.from;
        const prefix = inlineRPrefix(input.read(from, Math.min(from + 3, to)));
        if (prefix && from + prefix < to) {
          return { parser: r, overlay: [{ from: from + prefix, to }] };
        }
      }
      return null;
    })
  });
  const source = [
    new Language(data, documentParser, [], 'R Markdown'),
    syntaxHighlighting(highlighter)
  ];

  // A diff can start halfway through a formula, a string or an emphasized word.
  // Parse the enclosing blocks, but never put their unchanged text in the box.
  function fragment(doc, from, to) {
    const root = markdown.parse(doc.toString()).topNode;
    const start = Math.min(from, root.childAfter(from)?.from ?? from);
    const end = Math.max(to, root.childBefore(to)?.to ?? to);
    const prefix = (start ? '\n' : '') + doc.sliceString(start, from);
    const suffix = doc.sliceString(to, end);
    return EditorView.decorations.compute(['doc'], (state) => {
      const tree = documentParser.parse(prefix + state.doc + suffix);
      const marks = [],
        offset = prefix.length;
      highlightTree(
        tree,
        highlighter,
        (a, b, cls) => {
          marks.push(Decoration.mark({ class: cls }).range(a - offset, b - offset));
        },
        offset,
        offset + state.doc.length
      );
      return Decoration.set(marks);
    });
  }

  // Parse the whole draft on demand. The highlighter can stop at the viewport.
  // Top-level blocks exclude YAML, examples, equations and comments inside R.
  function outlineEntries({ doc }) {
    const text = doc.toString();
    const tree = markdown.parse(text);
    const entries = [],
      parents = [];
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
      const heading = headingLocation(text, node);
      const reference = 'L' + doc.lineAt(node.from).number;
      if (heading) {
        const { title, level, at } = heading;
        parents.length = level - 1;
        entries.push({
          kind: 'H' + level,
          title,
          reference,
          start: node.from,
          parent: parents.findLast(Boolean),
          at
        });
        parents.push(title);
      } else if (node.name === 'FencedCode') {
        const info = node.getChild('CodeInfo');
        if (!info) continue;
        const header = text.slice(info.from, info.to).trim();
        if (!isRChunk(header)) continue;
        const title = chunkName(header) || 'Unnamed chunk';
        entries.push({
          kind: 'R',
          title,
          reference,
          start: node.from,
          end: node.to,
          parent: parents.findLast(Boolean),
          at: node.getChild('CodeText')?.from ?? node.from
        });
      }
    }
    return entries;
  }

  function chunkName(header) {
    const options = header.slice(1, -1).trim().slice(1);
    const label = /(?:^|,)\s*label\s*=\s*([^,]+)/i.exec(options)?.[1] ?? options.split(',')[0];
    return label.trim().replace(/^(['"])(.*)\1$/, '$2');
  }

  return {
    source,
    fragment,
    outlineEntries,
    inlineRPrefix,
    blocks: (text) => markdown.parse(text).topNode
  };
})();
