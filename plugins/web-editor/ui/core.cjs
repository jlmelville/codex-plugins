// Adapter for the unchanged single-document modules from R Markdown Editor.
const cm = {
  state: require('@codemirror/state'),
  view: require('@codemirror/view'),
  commands: require('@codemirror/commands'),
  search: require('@codemirror/search'),
  merge: require('@codemirror/merge')
};
const findButton = document.querySelector('#find');
/* shared replace */
/* shared review */
/* shared passages */
/* shared changes */
/* shared find */
/* shared disk */
/* shared locations */
/* shared outline */
/* shared panes */
/* shared place */
module.exports = {
  rememberPlace,
  textPlace,
  previewReady,
  flushPlace,
  review,
  finder,
  findButton,
  selectedFile,
  FileSession,
  setStatus,
  reviewPanel,
  rewriteSlot,
  mountOutline,
  mountPanes,
  showPassage
};
