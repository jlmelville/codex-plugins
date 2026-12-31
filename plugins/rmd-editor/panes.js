// Keep the split in this tab. A narrow, stacked view has its own height ratio.
function mountPanes(resume) {
  const pair = document.querySelector('.panes');
  const divider = document.createElement('div');
  const stacked = matchMedia('(max-width: 620px)');
  const shares = { horizontal: 50, vertical: 50 };
  const min = 25,
    max = 75;
  divider.className = 'divider';
  divider.tabIndex = 0;
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-label', 'Source pane size');
  divider.setAttribute('aria-controls', 'source');
  divider.setAttribute('aria-valuemin', min);
  divider.setAttribute('aria-valuemax', max);
  divider.title = 'Drag or use arrow keys to resize. Double-click or press Enter to reset.';
  pair.querySelector('#pane').before(divider);

  function resize(value) {
    const axis = stacked.matches ? 'horizontal' : 'vertical';
    const size = Math.max(min, Math.min(max, Math.round(value ?? shares[axis])));
    shares[axis] = size;
    pair.style.setProperty('--source-size', size + 'fr');
    pair.style.setProperty('--preview-size', 100 - size + 'fr');
    divider.setAttribute('aria-orientation', axis);
    divider.setAttribute('aria-valuenow', size);
    divider.setAttribute('aria-valuetext', size + '% source, ' + (100 - size) + '% preview');
  }
  resize();
  stacked.addEventListener('change', () => resize());
  divider.ondblclick = () => resize(50);
  divider.onkeydown = (event) => {
    const axis = stacked.matches ? 'horizontal' : 'vertical';
    const sizes = {
      Home: min,
      End: max,
      Enter: 50,
      [stacked.matches ? 'ArrowUp' : 'ArrowLeft']: shares[axis] - 5,
      [stacked.matches ? 'ArrowDown' : 'ArrowRight']: shares[axis] + 5
    };
    if (!Object.hasOwn(sizes, event.key)) return;
    event.preventDefault();
    resize(sizes[event.key]);
  };
  bindDividerDrag(divider, pair, resize);

  // Check the toggle at paint time too. A scroll may already be queued.
  const follow = document.querySelector('#follow');
  follow.onchange = () => {
    if (follow.checked) resume();
  };
  return () => follow.checked;
}

function bindDividerDrag(divider, pair, resize) {
  divider.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const horizontal = divider.getAttribute('aria-orientation') === 'horizontal';
    const bounds = pair.getBoundingClientRect();
    const length = horizontal
      ? bounds.height - divider.offsetHeight
      : bounds.width - divider.offsetWidth;
    if (length <= 0) return;
    const origin = horizontal ? bounds.top + event.offsetY : bounds.left + event.offsetX;
    divider.setPointerCapture(event.pointerId);
    divider.classList.add('dragging');
    divider.onpointermove = (move) => {
      if (move.pointerId !== event.pointerId) return;
      const position = horizontal ? move.clientY : move.clientX;
      resize((100 * (position - origin)) / length);
    };
  };
  divider.onlostpointercapture = () => {
    divider.onpointermove = null;
    divider.classList.remove('dragging');
  };
}
