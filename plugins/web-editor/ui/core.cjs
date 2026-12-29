// Adapter for the unchanged single-document modules from R Markdown Editor.
const cm = {
  state: require('@codemirror/state'),
  view: require('@codemirror/view'),
  commands: require('@codemirror/commands'),
  search: require('@codemirror/search'),
  merge: require('@codemirror/merge')
};
const findButton = document.querySelector('#find');
// CodeMirror uses a nonstandard marker to focus custom search panels.
document
  .querySelector('#findTemplate')
  .content.querySelector('input')
  .setAttribute('main-field', 'true');
/* shared review */
/* shared find */
/* shared disk */
/* shared locations */
/* shared outline */
module.exports = {
  review,
  finder,
  findButton,
  selectedFile,
  FileSession,
  setStatus,
  labelChanges,
  mountOutline,
  showPassage
};
