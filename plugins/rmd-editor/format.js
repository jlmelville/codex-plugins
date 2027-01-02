// Map the selection and viewport through the edits. Replacing the entire
// document would lose the writer's place and invalidate outline jumps.
function applyFormat(editor, before, after) {
  const edits = cm.merge.diff(before, after, { scanLimit: 8192, timeout: 80 });
  const changes = editor.state.changes(
    edits.map(({ fromA, toA, fromB, toB }) => ({
      from: fromA,
      to: toA,
      insert: after.slice(fromB, toB)
    }))
  );
  editor.dispatch({
    changes,
    effects: editor.scrollSnapshot().map(changes),
    annotations: cm.commands.isolateHistory.of('full'),
    userEvent: 'input.format'
  });
}

function mountFormat(editor, session, request) {
  const button = document.querySelector('#format');
  // Keep the file's saved state and any conflict warning visible throughout.
  const hint = document.querySelector('#hint');
  const idle = hint.textContent;
  hint.setAttribute('role', 'status');
  let timer;
  function hasChanged(doc, saved) {
    return doc !== editor.state.doc || saved !== session.saved || session.transferring;
  }

  function report(message, warn = false) {
    clearTimeout(timer);
    hint.textContent = message;
    hint.classList.toggle('warn', warn);
    timer = setTimeout(
      () => {
        hint.textContent = idle;
        hint.classList.remove('warn');
      },
      warn ? 8000 : 3000
    );
  }

  button.hidden = false;
  button.onclick = async () => {
    editor.focus();
    if (session.transferring) return report('Wait for the file update, then try Format again.');
    const doc = editor.state.doc;
    const saved = session.saved;
    const text = doc.toString();
    button.disabled = true;
    clearTimeout(timer);
    hint.classList.remove('warn');
    hint.textContent = 'Formatting…';
    try {
      const result = await request('tools/call', { name: 'format_markdown', arguments: { text } });
      if (hasChanged(doc, saved)) return report('Draft changed · Try Format again');
      const formatted = result._meta?.text;
      if (typeof formatted !== 'string')
        return report(result.content?.[0]?.text || 'Formatting unavailable.', true);
      if (formatted === text) return report('Already formatted');
      applyFormat(editor, text, formatted);
      report(result._meta.news ? 'Formatted newest release' : 'Formatted');
    } catch {
      report('Could not format this draft.', true);
    } finally {
      button.disabled = false;
    }
  };
}
