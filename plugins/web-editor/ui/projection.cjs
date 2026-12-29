// Project a passive subset of the editor's HTML tree. Never insert the
// page's markup into a live document, even transiently while it is incomplete.
const { ensureSyntaxTree } = require('@codemirror/language');
const { parser } = require('@lezer/html');
const svgNS = 'http://www.w3.org/2000/svg';
const words = (s) => new Set(s.split(/\s+/));
const html = words(
  'a abbr address article aside b bdi bdo blockquote br button canvas caption cite code col colgroup data dd del details dfn div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main mark meter nav ol optgroup option output p picture pre progress q rp rt ruby s samp section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul var wbr'
);
const svg = words(
  'svg g title desc path circle ellipse rect line polyline polygon text tspan image'
);
const attrs = words(
  'class id lang dir hidden title role alt width height type value name min max required selected checked open disabled readonly placeholder for scope colspan rowspan start datetime reversed style'
);
const drawing = new Map(
  [
    ...words(
      'viewBox preserveAspectRatio x y x1 x2 y1 y2 cx cy r rx ry d points transform fill stroke stroke-width stroke-linecap stroke-linejoin text-anchor opacity font-size'
    )
  ].map((name) => [name.toLowerCase(), name])
);
const decoder = document.createElement('textarea');
function decode(raw) {
  if (!raw.includes('&')) return raw;
  decoder.innerHTML = raw.replaceAll('<', '&lt;');
  return decoder.value;
}
function attributes(tag, source) {
  const record = Object.create(null);
  for (const attr of tag.getChildren('Attribute')) {
    const key = attr.getChild('AttributeName');
    if (!key) continue;
    const token = attr.getChild('AttributeValue') || attr.getChild('UnquotedAttributeValue');
    const text = token ? source.slice(token.from, token.to) : '';
    record[source.slice(key.from, key.to).toLowerCase()] ??= decode(
      token?.name === 'AttributeValue' ? text.slice(1, -1) : text
    );
  }
  return record;
}
function copyAttributes(target, record) {
  for (const [key, value] of Object.entries(record)) {
    // HTML folds attribute names. Restore the SVG spelling of viewBox etc.
    const svgName = target.namespaceURI === svgNS ? drawing.get(key) : undefined;
    if (svgName || attrs.has(key) || key.startsWith('aria-') || key.startsWith('data-')) {
      if (/^[a-z][a-z0-9_.-]*$/.test(key)) target.setAttribute(svgName ?? key, value);
    }
  }
}
function element(doc, tag, props, parent) {
  if (tag === 'head') return doc.head;
  if (tag === 'html' || tag === 'body') {
    copyAttributes(tag === 'html' ? doc.documentElement : doc.body, props);
    // Body tags are optional. Keep visible children in the subtree we display.
    return doc.body;
  }
  const vector = tag === 'svg' || parent.namespaceURI === svgNS;
  if (!(vector ? svg : html).has(tag)) return null;
  const node = vector ? doc.createElementNS(svgNS, tag) : doc.createElement(tag);
  copyAttributes(node, props);
  parent.append(node);
  return node;
}

function project(state) {
  const source = state.doc.toString();
  const tree = ensureSyntaxTree(state, source.length, 50) || parser.parse(source);
  const doc = document.implementation.createHTMLDocument('');
  const runs = [],
    images = [],
    sheets = [];
  function visit(node, parent) {
    if (node.name === 'Element') return visitElement(node, parent);
    if (
      !['Text', 'EntityReference', 'CharacterReference', 'InvalidEntity', 'TextareaText'].includes(
        node.name
      )
    )
      return;
    const raw = source.slice(node.from, node.to);
    const text = doc.createTextNode(node.name === 'Text' ? raw : decode(raw));
    parent.append(text);
    if (text.data.trim()) runs.push({ node: text, from: node.from, to: node.to });
  }
  function collectStyle(tag, node, props) {
    if (tag === 'style') {
      const text = node.getChild('StyleText');
      if (text) sheets.push({ css: source.slice(text.from, text.to), media: props.media });
      return true;
    }
    if (tag === 'link' && props.href && !('disabled' in props)) {
      const rel = words((props.rel ?? '').toLowerCase());
      if (rel.has('stylesheet') && !rel.has('alternate')) {
        sheets.push({ url: props.href, media: props.media });
      }
      return true;
    }
    return false;
  }
  function visitElement(node, parent) {
    const open = node.firstChild;
    const key = open?.getChild('TagName');
    if (!key) return;
    const tag = source.slice(key.from, key.to).toLowerCase();
    const props = attributes(open, source);
    if (collectStyle(tag, node, props)) return;
    const target = element(doc, tag, props, parent);
    if (!target) return;
    if (tag === 'img' || tag === 'image') {
      const attr = tag === 'img' ? 'src' : 'href';
      if (props[attr]) images.push({ node: target, attr, url: props[attr] });
    }
    for (let child = open.nextSibling; child; child = child.nextSibling) visit(child, target);
  }
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) visit(node, doc.body);
  return { doc, runs, images, sheets };
}
module.exports = { project };
