const { project } = require('./projection.cjs');

function destination(parent, content) {
  if (parent.closest('[hidden]')) return null;
  const heading = parent.closest('h1,h2,h3,h4,h5,h6');
  if (heading) return heading;
  if (content.contains(parent) && !parent.closest('nav')) return parent.closest('a');
  return null;
}

// Use the same inert text and source offsets as the preview. No assets are
// loaded. In particular an article link is a position, never a URL to open.
function outlineEntries(state) {
  const { doc, runs } = project(state);
  const content = doc.querySelector('main') || doc.body;
  const singleTitle = doc.querySelectorAll('h1').length === 1;
  const entries = [],
    parents = [];
  let last;
  for (const { node, from } of runs) {
    const target = destination(node.parentElement, content);
    if (!target || target === last) continue;
    last = target;
    const heading = target.localName !== 'a';
    const title = target.textContent.trim().replace(/\s+/g, ' ');
    if (heading) parents.length = Number(target.localName[1]) - 1;
    const at = from + node.data.length - node.data.trimStart().length;
    entries.push({
      title,
      kind: target.tagName,
      parent:
        heading && parents.length === 1 && singleTitle ? undefined : parents.findLast(Boolean),
      reference: 'L' + state.doc.lineAt(at).number,
      start: at,
      at,
      searchOnly: !heading
    });
    if (heading) parents.push(title);
  }
  return entries;
}

module.exports = { outlineEntries };
