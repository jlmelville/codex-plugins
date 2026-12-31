const { EditorView } = require('@codemirror/view');
const { uncollapseUnchanged } = require('@codemirror/merge');

function scrollToRun(page, runs, pos, caret) {
  const range = page.createRange();
  const index = runs.findIndex((r) => r.to >= pos);
  const first = index < 0 ? runs.length - 1 : index;
  for (let i = first; i < runs.length; i++) {
    const run = runs[i];
    range.selectNodeContents(run.node);
    if (!range.getClientRects().length) continue;
    const offset = Math.min(run.node.length, Math.max(0, pos - run.from));
    range.setStart(run.node, offset);
    range.collapse(true);
    const top = range.getBoundingClientRect().top;
    const height = page.defaultView.innerHeight;
    if (!caret || top < 32 || top > height - 52) page.defaultView.scrollBy(0, top - height * 0.32);
    break;
  }
}

// Text nodes are paired directly with source ranges, including repeated
// phrases and whitespace hidden by HTML layout. Entities have their own run.
function navigation(editor, page, following) {
  let runs = [],
    snapshot,
    queued,
    preferCaret = false;
  function follow() {
    queued = null;
    const caret = preferCaret;
    preferCaret = false;
    if (!following() || snapshot !== editor.state.doc || !runs.length) return;
    const scroller = editor.scrollDOM;
    const y = scroller.scrollTop + scroller.clientHeight * 0.32;
    const pos = caret ? editor.state.selection.main.head : editor.lineBlockAtHeight(y).from;
    if (pos === 0 || (!caret && scroller.scrollTop < 2)) {
      page.defaultView.scrollTo(0, 0);
      return;
    }
    scrollToRun(page, runs, pos, caret);
  }
  function schedule(caret = false) {
    if (!following()) return;
    preferCaret ||= caret;
    queued ??= requestAnimationFrame(follow);
  }
  function jump() {
    if (snapshot !== editor.state.doc) return;
    const selection = page.getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const run = runs.find((r) => r.node === range.startContainer);
    if (!run) return;
    const anchor = run.from + range.startOffset;
    const block = editor.lineBlockAt(anchor);
    const effects = [EditorView.scrollIntoView(anchor, { y: 'center' })];
    if (block.widget) effects.push(uncollapseUnchanged.of(block.from));
    editor.dispatch({ selection: { anchor }, effects, userEvent: 'select.preview' });
    editor.focus();
  }
  page.addEventListener('dblclick', jump);
  return {
    schedule,
    bind(doc, textRuns) {
      snapshot = doc;
      runs = textRuns;
      schedule(true);
    }
  };
}
module.exports = { navigation };
