// Only update uniquely matched paragraphs. Never use the fuzzy scroll landmarks.
const proseDraft = (() => {
  const normalize = (s) => s.replace(/\s+/gu, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  const tags = { InlineCode: 'code', Emphasis: 'em', StrongEmphasis: 'strong', Link: 'a' };

  // Accept a single layer of formatting. An extra child between delimiters
  // means nested Markdown, e.g. a link inside emphasis, which waits for Save.
  function inline(text, child) {
    const tag = tags[child.name];
    if (!tag) return;
    const open = child.firstChild,
      close = open.nextSibling;
    if (tag === 'a' ? close?.name !== 'LinkMark' : close?.to !== child.to) return;
    let label = text.slice(open.to, close.from);
    if (tag === 'code') {
      if (rmdSyntax.inlineRPrefix(label)) return;
      label = label.trim();
    }
    return { tag, label, raw: text.slice(child.from, child.to) };
  }

  function paragraph(text, block) {
    if (block?.name !== 'Paragraph') return;
    const parts = [],
      links = [];
    let start = block.from;
    for (let child = block.firstChild; child; child = child.nextSibling) {
      const part = inline(text, child);
      if (!part) return;
      if (part.tag === 'a') links.push(part.raw);
      if (start < child.from) parts.push(text.slice(start, child.from));
      parts.push(part);
      start = child.to;
    }
    if (start < block.to) parts.push(text.slice(start, block.to));
    return { parts, links, from: block.from, to: block.to, raw: text.slice(block.from, block.to) };
  }

  function key(parts) {
    return JSON.stringify(
      parts.map((p) => (typeof p === 'string' ? normalize(p) : [p.tag, normalize(p.label)]))
    );
  }

  function unique(map, id, value) {
    map.set(id, map.has(id) ? null : value);
  }

  function match(page, source) {
    const nodes = new Map(),
      blocks = new Map();
    const root = page.querySelector('main') || page.body;
    for (const p of root.querySelectorAll('p')) {
      const parts = Array.from(p.childNodes, (child) =>
        child.nodeType === Node.TEXT_NODE
          ? child.data
          : { tag: child.localName, label: child.textContent }
      );
      unique(nodes, key(parts), p);
    }
    for (let block = rmdSyntax.blocks(source).firstChild; block; block = block.nextSibling) {
      const item = paragraph(source, block);
      if (item) unique(blocks, key(item.parts), item);
    }
    const matches = [];
    for (const [id, item] of blocks) {
      const p = nodes.get(id);
      if (!item || !p) continue;
      matches.push({ ...item, p, nodes: Array.from(p.childNodes) });
    }
    return matches;
  }

  // Check the live block boundaries too. A removed blank line can merge
  // paragraphs, and an earlier fence can turn subsequent prose into code.
  function liveBlocks(state, text) {
    const parsed = cm.language.syntaxTree(state).topNode;
    let complete;
    return (from, to) => {
      if (!complete && !cm.language.syntaxTreeAvailable(state, to)) {
        complete = rmdSyntax.blocks(text);
      }
      const block = (complete ?? parsed).childAfter(from);
      if (block?.from === from && block.to === to) return paragraph(text, block);
    };
  }

  // Links always come from the saved render. New elements have no attributes,
  // and even HTML inside a code span is only text. Keep saved nodes for Undo.
  function show(item, next) {
    const links = item.nodes.filter((node) => node.localName === 'a');
    const children = next.parts.map((part, i) => {
      if (typeof part === 'string') return part === item.parts[i] ? item.nodes[i] : part;
      if (part.tag === 'a') return links.shift();
      if (part.raw === item.parts[i]?.raw) return item.nodes[i];
      const node = item.p.ownerDocument.createElement(part.tag);
      node.textContent = part.label;
      return node;
    });
    item.p.replaceChildren(...children);
  }

  // A change spanning a paragraph boundary invalidates both sides, but
  // cannot prevent an independent edit further down the page.
  function* paragraphChanges(matches, changes) {
    let i = 0;
    for (const item of matches) {
      while (changes[i]?.fromA < item.from) i++;
      if (!changes[i]) break;
      const start = i;
      while (changes[i]?.fromA <= item.to) i++;
      if (start === i || changes[start - 1]?.toA > item.from) continue;
      if (changes[i - 1].toA <= item.to) yield [item, changes.slice(start, i)];
    }
  }

  // The diff's B offsets include length changes in skipped headings, code, etc.
  function patches(source, state, matches) {
    const text = state.doc.toString();
    const changes = cm.merge.diff(source, text, { scanLimit: 500 });
    const lookup = liveBlocks(state, text);
    const updates = new Map();
    let applied = 0;
    for (const [item, group] of paragraphChanges(matches, changes)) {
      const first = group[0],
        last = group.at(-1);
      const next = lookup(item.from + first.fromB - first.fromA, item.to + last.toB - last.toA);
      if (
        !next ||
        next.links.length !== item.links.length ||
        next.links.some((raw, i) => raw !== item.links[i])
      )
        continue;
      updates.set(item, next);
      applied += group.length;
    }
    return { updates, partial: applied < changes.length };
  }

  return (page, source) => {
    const matches = match(page, source);
    let live = new Map();
    return (state) => {
      const { updates, partial } = state ? patches(source, state, matches) : { updates: new Map() };
      for (const item of live.keys()) {
        if (!updates.has(item)) item.p.replaceChildren(...item.nodes);
      }
      for (const [item, next] of updates) {
        if (live.get(item)?.raw !== next.raw) show(item, next);
      }
      live = updates;
      if (updates.size) return partial ? 'partial' : 'complete';
    };
  };
})();
