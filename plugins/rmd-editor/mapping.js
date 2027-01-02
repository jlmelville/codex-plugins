// Keep offsets in the original UTF-16 text. Mask markup and link destinations
// with spaces so visible link labels and formatted words still point into it.
function words(text) {
  const visible = text.replace(/<[^>]*>|\]\([^)]+\)/g, (m) => ' '.repeat(m.length));
  return Array.from(visible.matchAll(/[\p{L}\p{M}\p{N}_]+/gu));
}

// MathML textContent includes both the typeset symbols and the hidden TeX.
// Count only the TeX when matching a passage or the text before a clicked word.
function sourceText(node) {
  if (!node.querySelector('math')) return node.textContent;
  const copy = node.cloneNode(true);
  for (const tex of copy.querySelectorAll('math annotation[encoding="application/x-tex"]')) {
    tex.closest('math').replaceWith(' ' + tex.textContent + ' ');
  }
  return copy.textContent;
}

function indexBlocks(text, key) {
  const edge = 32;
  const blocks = new Map();
  // Tight Markdown lists have no blank line between consecutive items.
  for (const block of text.matchAll(/^.+(?:\n(?![ \t]*(?:[-+*]|\d+[.)])[ \t]).+)*/gm)) {
    const fingerprint = key(block[0]);
    if (!fingerprint) continue;
    for (const part of new Set([fingerprint.slice(0, edge), fingerprint.slice(-edge)])) {
      // A repeated passage is ambiguous. Try the other end or skip it.
      blocks.set(part, blocks.has(part) ? null : block);
    }
  }
  return { blocks, edge };
}
function matchTitle(page, text, key, sources) {
  const title = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(text)?.[0].match(/^title:[ \t]*(.+)$/m);
  const heading = page.querySelector('h1');
  if (title && heading && key(title[1]) === key(sourceText(heading))) {
    sources.set(heading, {
      text: title[1],
      offset: title.index + title[0].length - title[1].length
    });
  }
}
const previewBlocks = 'h1,h2,h3,h4,h5,h6,p,summary,li:not(:has(p,ul,ol))';
function landmarksFor(page, editor) {
  const text = editor.state.doc.toString();
  const key = (s) =>
    words(s)
      .map((w) => w[0])
      .join('')
      .toLowerCase();
  const sources = new WeakMap();
  // Either end can still match the last render while the other is being edited.
  const { blocks, edge } = indexBlocks(text, key);
  matchTitle(page, text, key, sources);
  const points = [[0, 0]];
  const root = page.querySelector('main') || page.body;
  const scroll = page.scrollingElement.scrollTop;
  for (const node of root.querySelectorAll(previewBlocks)) {
    if (sources.has(node)) continue; // Preserve the YAML title's source position.
    // Chromium can report boxes for the hidden children of a closed fold.
    if (node.localName !== 'summary' && node.closest('details:not([open])')) continue;
    const label = key(sourceText(node));
    const block = blocks.get(label.slice(0, edge)) || blocks.get(label.slice(-edge));
    if (!block || !node.getClientRects().length) continue;
    sources.set(node, { text: block[0], offset: block.index });
    const start = editor.lineBlockAt(block.index);
    const end = editor.lineBlockAt(block.index + block[0].length);
    const dst = node.getBoundingClientRect();
    if (start.top <= points.at(-1)[0] || dst.top + scroll < points.at(-1)[1]) continue;
    points.push([start.top, dst.top + scroll], [end.bottom, dst.bottom + scroll]);
  }
  points.push([editor.scrollDOM.scrollHeight, page.scrollingElement.scrollHeight]);
  return { points, sources };
}

function wordOffset(page, node, selected, source) {
  const before = page.createRange();
  before.selectNodeContents(node);
  before.setEnd(selected.startContainer, selected.startOffset);
  const start = sourceText(before.cloneContents()).length;
  const rendered = words(sourceText(node));
  const i = rendered.findIndex((w) => w.index + w[0].length > start);
  if (i < 0 || rendered[i].index >= start + selected.toString().length) return;

  // Match the occurrence from either unchanged end of the paragraph. A draft
  // may have gained or lost words since the last render.
  const draft = words(source.text);
  const left = rendered.slice(0, i + 1).every((w, j) => w[0] === draft[j]?.[0]);
  const right = rendered.slice(i).every((w, j) => w[0] === draft.at(i + j - rendered.length)?.[0]);
  const tail = draft.length - (rendered.length - i);
  // Prefer the paragraph start to a guess if the two ends disagree.
  let word = draft[0];
  if (left && (!right || i === tail)) word = draft[i];
  else if (right && !left) word = draft[tail];
  if (word) return source.offset + word.index;
}

function inView(target, view) {
  const height = view.clientHeight;
  // Keep the preview still while typing within the visible passage.
  return (
    target > view.scrollTop + Math.max(62, height * 0.15) && target < view.scrollTop + height * 0.85
  );
}
function previewOffset(editor, points, top, useCaret) {
  const scroller = editor.scrollDOM;
  let y = top + scroller.clientHeight / 2;
  if (useCaret) {
    const caret = editor.coordsAtPos(editor.state.selection.main.head);
    if (caret) {
      const pos = caret.top - editor.documentTop;
      if (pos >= top && pos < top + scroller.clientHeight) y = pos;
    }
  }
  // Interpolate through plots, chunks and collapsed sections between prose.
  const i = points.findIndex(([x]) => x > y);
  if (i < 1) return;
  const [x1, y1] = points[i - 1];
  const [x2, y2] = points[i];
  return y1 + ((y - x1) * (y2 - y1)) / (x2 - x1);
}
function scrollPreview(editor, view, points, useCaret, folded) {
  const scroller = editor.scrollDOM;
  // CodeMirror measures lines and caret positions from the first line.
  // Ctrl+Home can leave some of the padding above that line scrolled away.
  const top = scroller.scrollTop - editor.documentPadding.top;
  if (!useCaret && top <= 0 && !folded) {
    return view.scrollTo({ top: 0, behavior: 'instant' });
  }
  const height = view.clientHeight;
  const target = previewOffset(editor, points, top, useCaret);
  if (target === undefined) return;
  if (useCaret && inView(target, view)) return;
  view.scrollTo({ top: target - height / 2, behavior: 'instant' });
}
