// Text, line endings and the write precondition travel together. The host
// supplies one resource handle. Neither action accepts a path from the UI.
function selectedFile(request, uri, { uniformLines = false } = {}) {
  const token = (value) => (typeof value === 'string' && value ? value : null);

  async function read(previous) {
    const result = await request('resources/read', {
      uri,
      _meta: { 'openai/resource': { representation: 'text' } }
    });
    const entry = result.contents.find((item) => item.uri === uri);
    if (typeof entry?.text !== 'string') throw new Error('Missing file text');
    const meta = entry._meta?.['openai/resource'];
    const mixed = uniformLines && mixedEndings(entry.text);
    const latest = {
      mixed,
      // Preview compares the exact saved source, including mixed line endings.
      raw: entry.text,
      text: entry.text.replace(/\r\n?/g, '\n'),
      newline: entry.text.includes('\r\n') ? '\r\n' : '\n',
      etag: meta?.writable === true ? token(meta.etag) : null
    };
    return previous ? changedVersion(previous, latest) : latest;
  }

  function changedVersion(previous, latest) {
    if (latest.mixed) throw new MixedEndings();
    if (!latest.etag) throw new Error('Missing write version');
    if (latest.etag !== previous.etag) return latest;
    if (latest.text !== previous.text || latest.newline !== previous.newline)
      throw new Error('Inconsistent write version');
    return null;
  }

  async function write(version, text) {
    if (!version.etag || version.mixed) throw new Error('Read only');
    // Choosing the disk text throughout needs confirmation, not a rewrite.
    if (text === version.text) return (await read(version)) ? null : version;
    const raw = text.replaceAll('\n', version.newline);
    const reply = await request('openai/resources/write', {
      uri,
      ifMatch: version.etag,
      text: raw
    });
    if (reply.outcome === 'conflict') return null;
    if (reply.outcome !== 'saved' || !token(reply.etag)) throw new Error('Save unconfirmed');
    return { ...version, text, raw, etag: reply.etag };
  }
  return { read, write };
}

// Refuse a rewrite that would silently change unrelated source lines.
class MixedEndings extends Error {}
function mixedEndings(text) {
  const remaining = text.replaceAll('\r\n', '');
  return remaining.includes('\r') || (remaining.length !== text.length && remaining.includes('\n'));
}

// A selected, plain-text copy also works in a sandbox without clipboard
// permission. CodeMirror's rendered DOM can omit folded and offscreen text.
function showDraft(text) {
  const dialog = document.querySelector('#draftCopy');
  const field = dialog.querySelector('textarea');
  field.value = text;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclose = () => (field.value = '');
  dialog.showModal();
  field.focus();
  field.select();
}

function setStatus(text, warn = false) {
  const statusLine = document.querySelector('#status');
  statusLine.textContent = text;
  statusLine.classList.toggle('warn', warn);
}

// One selected text document per viewer. Only confirmed writes and clean
// reloads advance saved. The exact disk snapshot stays separate from the
// mutable decisions in Review. HTML previews drafts and needs no save hooks.
class FileSession {
  button = document.querySelector('#save');
  reload = document.querySelector('#reload');
  copy = document.querySelector('#copyDraft');
  compare = document.querySelector('#compare');
  mark = document.querySelector('#checkpoint');
  reviewButton = document.querySelector('#review');
  reviewBar = document.querySelector('#reviewBar');
  transferring = false;
  reloadRequired = false;

  constructor(editor, file, initial, comparisons, preview = {}) {
    this.editor = editor;
    this.file = file;
    this.saved = initial;
    this.opened = initial.text;
    this.views = comparisons;
    this.preview = preview;
    this.bind();
    this.update();
  }

  bind() {
    if (!navigator.platform.startsWith('Mac'))
      this.button.querySelector('kbd').textContent = 'Ctrl+S';
    this.button.onclick = () => this.save();
    this.reload.onclick = () => this.reloadAndReview();
    this.copy.onclick = () => showDraft(this.text);
    this.mark.onclick = () => this.checkpointHere();
    this.reviewButton.disabled = false;
    this.reviewButton.onclick = () => this.toggleReview();
    this.compare.onchange = () => {
      this.select(this.compare.value);
      this.views.showReview(true);
      if (document.querySelector('#compact').checked) this.views.jump(0);
    };
    document.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!document.querySelector('dialog[open]')) this.save();
      }
    });
  }

  get text() {
    return this.editor.state.doc.toString();
  }

  get dirty() {
    return this.reloadRequired || !!this.disk || this.saved.text !== this.text;
  }

  finishOpen(readOnlyReason) {
    // The writer can already edit or start a save while the position loads.
    if (this.dirty || this.transferring) return;
    setStatus(readOnlyReason || 'Ready', !!readOnlyReason);
    if (document.activeElement === document.body) this.editor.focus();
  }

  update() {
    const dirty = this.dirty;
    const locked = this.transferring || this.editor.state.readOnly;
    this.button.disabled = locked || !dirty;
    this.reload.disabled = locked || this.reviewButton.disabled || !!this.preview.busy?.();
    this.views.updateReload?.(this.reload.disabled, this.reloadRequired || !!this.disk);
    this.updateCheckpoint(dirty, locked);
    this.preview.update?.(dirty, this.transferring);
  }

  updateCheckpoint(dirty, locked) {
    // Keep can change the comparison even if the draft returns to the saved text.
    this.mark.disabled = locked || dirty;
    this.mark.title =
      dirty || this.transferring
        ? 'Save your edits before setting a checkpoint.'
        : 'Use the saved text as a comparison until you refresh or close this tab.';
  }

  onEdit(change) {
    if (change.selectionSet || change.docChanged) placeChanged();
    if (change.docChanged) this.update();
    if (this.transferring || this.reloadRequired) return;
    if (!this.disk) {
      if (change.docChanged) setStatus(this.dirty ? 'Unsaved' : 'Unchanged');
    } else if (review.matches(change.startState, 'disk') !== review.matches(change.state, 'disk')) {
      this.diskStatus();
    }
  }

  select(key, doc) {
    this.compare.value = key;
    this.editor.dispatch(review.compare(key, doc));
  }

  checkpointHere() {
    if (this.mark.disabled) return;
    if (!this.checkpoint) {
      this.compare.add(new Option('Checkpoint · this tab', 'checkpoint'));
      this.compare.disabled = false;
      this.mark.textContent = 'Replace checkpoint';
    }
    this.checkpoint = this.editor.state.doc;
    this.select('checkpoint', this.checkpoint);
    this.views.showReview(true);
    this.update();
    this.editor.focus();
  }

  async prepareReview() {
    if (this.editor.state.field(review.baseline)) return;
    let meta;
    try {
      meta = await this.views.baseline();
    } catch {
      // A missing Git lookup still permits comparison to the text at open.
    }
    const git = typeof meta?.original === 'string' && typeof meta.revision === 'string';
    this.compare.options[0].textContent = git
      ? 'Git · ' + meta.revision.slice(0, 8)
      : 'Text at open · No Git version';
    this.editor.dispatch(review.start(git ? meta.original : this.opened));
  }

  async toggleReview() {
    if (!this.reviewBar.hidden) return this.views.showReview(false);
    this.reviewButton.disabled = true;
    this.update();
    await this.prepareReview();
    this.reviewButton.disabled = false;
    this.update();
    this.showFirst();
  }

  showFirst() {
    this.views.showReview(true);
    this.views.jump(0);
  }

  conflict(message) {
    this.preview.pause?.();
    this.reloadRequired = true;
    this.copy.hidden = false;
    setStatus(message, true);
  }

  diskStatus() {
    if (review.matches(this.editor.state, 'disk')) setStatus('Review complete · Save to finish');
    else setStatus('Choose which text to keep before saving.', true);
  }

  compareDisk(latest) {
    this.copy.hidden = false;
    if (!this.disk) this.compare.add(new Option('Disk · at last read', 'disk'));
    this.compare.disabled = false;
    // Rechecking the same version should not undo the writer's decisions.
    const doc = this.disk === latest ? undefined : cm.state.Text.of(latest.text.split('\n'));
    this.disk = latest;
    this.select('disk', doc);
    this.diskStatus();
  }

  leaveDisk(reloading = false) {
    this.disk = undefined;
    this.copy.hidden = true;
    const selected = this.compare.value === 'disk';
    this.compare.querySelector('[value=disk]')?.remove();
    this.compare.disabled = this.compare.options.length === 1;
    if (this.checkpoint && (selected || reloading)) this.select('checkpoint');
    else if (selected) this.select('file');
    if (selected && !reloading && !this.reviewBar.hidden) this.views.showReview(true);
  }

  acceptDisk(latest) {
    // Capture only clean text about to be replaced, never a conflict draft.
    // A manual checkpoint stays independent and takes priority on reload.
    if (!this.dirty && this.saved.text !== latest.text) {
      if (!this.compare.querySelector('[value=reload]'))
        this.compare.add(new Option('Before reload', 'reload'));
      this.select('reload', this.editor.state.doc);
    }
    this.leaveDisk(true);
    // Undo can restore the earlier text, never the old write condition.
    if (this.text !== latest.text) {
      this.editor.dispatch({
        changes: { from: 0, to: this.editor.state.doc.length, insert: latest.text },
        annotations: cm.commands.isolateHistory.of('full'),
        userEvent: 'input.reload'
      });
    }
    this.saved = latest;
    placeChanged();
    setStatus('Reloaded');
  }

  reviewLatest(latest) {
    this.preview.pause?.();
    const draft = this.text;
    if (draft === this.saved.text || draft === latest.text) this.acceptDisk(latest);
    else this.compareDisk(latest);
    this.showFirst();
  }

  async reloadAndReview() {
    if (this.reload.disabled) return;
    const before = this.editor.state.doc;
    this.transferring = true;
    this.reviewButton.disabled = true;
    this.update();
    setStatus('Checking disk…');
    try {
      const latest = (await this.file.read(this.disk ?? this.saved)) ?? this.disk;
      this.reloadRequired = false;
      if (!latest) {
        this.copy.hidden = true;
        return setStatus(this.dirty ? 'Unsaved · No new version' : 'No new version found');
      }
      await this.prepareReview();
      if (this.editor.state.doc !== before || document.querySelector('dialog[open]')) {
        return this.conflict('Draft kept. Reload again to compare with disk.');
      }
      this.reviewLatest(latest);
    } catch (error) {
      this.conflict(
        error instanceof MixedEndings
          ? 'Mixed or unsupported line endings on disk. Your draft is still here.'
          : 'Could not reload. Your draft is still here.'
      );
    } finally {
      this.reviewButton.disabled = false;
      this.transferring = false;
      this.update();
    }
  }

  readyToSave() {
    if (this.reloadRequired) {
      setStatus('Choose Reload & review before saving.', true);
      this.reload.focus();
      return false;
    }
    if (!this.disk || review.matches(this.editor.state, 'disk')) return true;
    this.select('disk');
    this.showFirst();
    this.diskStatus();
    return false;
  }

  async save(openPreview = false) {
    if (this.button.disabled || !this.readyToSave()) return;
    const draft = this.text;
    this.transferring = true;
    this.update();
    setStatus('Saving…');
    try {
      const result = await this.file.write(this.disk ?? this.saved, draft);
      if (!result) return this.conflict('File changed on disk. Reload & review to compare.');
      this.saved = result;
      placeChanged();
      this.leaveDisk();
      this.preview.saved?.(openPreview);
      setStatus(this.saved.text === this.text ? 'Saved' : 'Unsaved');
    } catch {
      this.conflict('Save not confirmed. Reload & review to check the file.');
    } finally {
      this.transferring = false;
      this.update();
    }
  }
}

// Store the first visible line separately from the selection. A reader can
// scroll many pages away from the cursor without moving it.
function textPlace(session) {
  const view = session.editor;
  const scroller = view.scrollDOM;
  let saved, revision;
  function version() {
    if (saved !== session.saved) {
      saved = session.saved;
      revision = placeStamp(saved.text);
    }
    return revision;
  }
  function capture() {
    if (session.transferring || session.dirty) return null;
    const { anchor, head } = view.state.selection.main;
    const source = Math.max(0, Math.round(scroller.scrollTop));
    const line = view.lineBlockAtHeight(Math.max(0, source - view.documentPadding.top));
    // scrollIntoView aligns the text itself, excluding the line's leading.
    const rect = view.coordsAtPos(line.from);
    const position = {
      revision: version(),
      anchor,
      head,
      source,
      top: line.from,
      offset: rect ? Math.max(0, Math.round(scroller.getBoundingClientRect().top - rect.top)) : 0
    };
    // An edit elsewhere may shift every offset. Keep only a numeric hint
    // for the current passage, preferring a visible caret over a blank line.
    const caret = view.lineBlockAt(head);
    const visible = caret.bottom > source && caret.top < source + scroller.clientHeight;
    const text = view.state.doc.lineAt(visible ? head : line.from).text;
    if (text.trim()) position.identity = placeStamp(text);
    return position;
  }
  function restore(position) {
    const { anchor, head, top, offset } = position;
    const { doc } = view.state;
    if (position.revision !== version()) {
      const at = uniqueLine(doc, position.identity);
      if (at !== undefined)
        view.dispatch({
          selection: { anchor: at },
          effects: cm.view.EditorView.scrollIntoView(at, { y: 'start' })
        });
      return false;
    }
    if (!(anchor <= doc.length && head <= doc.length && top <= doc.length)) return false;
    // Let CodeMirror measure wrapped lines before applying the scroll target.
    view.dispatch({
      selection: { anchor, head },
      effects: position.source
        ? cm.view.EditorView.scrollIntoView(top, { y: 'start', yMargin: -(offset ?? 0) })
        : []
    });
    return true;
  }
  return { scroller, capture, restore };
}

function uniqueLine(doc, stamp) {
  if (stamp === undefined) return;
  let found;
  for (let i = 1; i <= doc.lines; ++i) {
    const line = doc.line(i);
    if (placeStamp(line.text) !== stamp) continue;
    if (found !== undefined) return;
    found = line.from;
  }
  return found;
}
