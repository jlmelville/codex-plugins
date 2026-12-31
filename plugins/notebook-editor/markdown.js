// Parse into an inert template. Keep only passive prose and math elements,
// with no links, URLs, event handlers, styles or author-controlled IDs.
// Pandoc can put a block's data-pos on a wrapping div instead of
// the paragraph. Keep that passive container for alignment and word jumps.
const proseTags = new Set(
  (
    'div p h1 h2 h3 h4 h5 h6 a strong em del s sup sub br hr code pre blockquote ' +
    'ul ol li dl dt dd table thead tbody tfoot tr th td caption'
  ).split(' ')
);
const mathTags = new Set(
  (
    'math semantics annotation mrow mi mn mo ms mtext mspace msqrt mroot ' +
    'mfrac msub msup msubsup munder mover munderover mtable mtr mtd mstyle mphantom mpadded ' +
    'menclose mmultiscripts mprescripts none'
  ).split(' ')
);
const mathAttrs = new Set(
  (
    'display encoding mathvariant displaystyle scriptlevel columnalign ' +
    'columnspacing rowspacing stretchy form lspace rspace fence separator accent accentunder ' +
    'largeop movablelimits linethickness notation width height depth'
  ).split(' ')
);

function cleanAttributes(node, tag, isMath) {
  for (const attr of [...node.attributes]) {
    if (
      isMath
        ? mathAttrs.has(attr.name)
        : attr.name === 'data-pos' || (tag === 'ol' && attr.name === 'start')
    )
      continue;
    node.removeAttribute(attr.name);
  }
}

function unwrapSpan(node, positions) {
  // Keep Pandoc's original token positions without the wrapper spans.
  if (positions && node.dataset.pos) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) positions.set(child, node.dataset.pos);
    }
  }
  node.replaceWith(...node.childNodes);
}

function passiveMarkdown(html, positions) {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const node of template.content.querySelectorAll('*')) {
    const tag = node.localName,
      isMath = node.namespaceURI === 'http://www.w3.org/1998/Math/MathML';
    if (tag === 'span') {
      unwrapSpan(node, positions);
      continue;
    }
    if (!(isMath ? mathTags : proseTags).has(tag)) {
      node.replaceWith(document.createTextNode(tag === 'img' ? node.alt || '' : ''));
      continue;
    }
    cleanAttributes(node, tag, isMath);
  }
  for (const eq of template.content.querySelectorAll('math[display=block]')) {
    eq.closest('p')?.classList.add('equation');
  }
  return template.content;
}
