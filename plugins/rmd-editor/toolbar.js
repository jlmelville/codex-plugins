function mountFontSize(editor) {
  const smaller = document.querySelector('#smaller');
  const larger = document.querySelector('#larger');
  const reset = document.querySelector('#fontReset');
  const size = () => parseFloat(getComputedStyle(editor.scrollDOM).fontSize);
  function update() {
    const current = size();
    smaller.disabled = current <= 11;
    larger.disabled = current >= 22;
    reset.textContent = current;
    reset.setAttribute('aria-label', 'Reset font size, currently ' + current + ' pixels');
  }
  function adjust(delta) {
    const position = editor.scrollSnapshot();
    const style = document.body.style;
    if (delta) style.setProperty('--source-font', size() + delta + 'px');
    else style.removeProperty('--source-font');
    editor.dispatch({ effects: position });
    update();
  }
  smaller.onclick = () => adjust(-1);
  larger.onclick = () => adjust(1);
  reset.onclick = () => adjust(0);
  reset.disabled = false;
  matchMedia('(max-width: 600px)').addEventListener('change', update);
  update();
}

function mountToolbar(editor) {
  mountFontSize(editor);
  const more = document.querySelector('#reviewMore');
  const options = document.querySelector('#reloadOptions');
  const reload = document.querySelector('#reload');
  options.addEventListener('toggle', () => {
    if (options.matches(':popover-open')) reload.focus();
  });
  options.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') event.stopPropagation();
  });
  reload.addEventListener('click', () => {
    if (options.matches(':popover-open')) options.hidePopover();
  });
  return (disabled, conflict) => {
    more.disabled = disabled;
    more.hidden = conflict;
    options.toggleAttribute('popover', !conflict);
  };
}
