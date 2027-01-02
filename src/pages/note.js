(function () {
  const TITLE_MAX = 60;
  const params = new URLSearchParams(location.search);
  let noteId = (params.get('id') || location.hash.replace(/^#/, '') || '').replace(/[^a-z0-9_-]/gi, '');
  if (!noteId) {
    noteId = 'n' + Date.now().toString(36);
    try {
      const next = new URLSearchParams(location.search);
      next.set('id', noteId);
      history.replaceState(null, '', location.pathname + '?' + next.toString());
    } catch (_) {}
  }
  const KEY = 'aura_note_' + noteId;

  const titleEl = document.getElementById('noteTitle');
  const crumbEl = document.getElementById('crumbTitle');
  const editorEl = document.getElementById('noteEditor');
  const statusEl = document.getElementById('statusText');
  const saveBtn = document.getElementById('saveBtn');
  const copyNoteBtn = document.getElementById('copyNoteBtn');
  const newNoteBtn = document.getElementById('newNoteBtn');
  const fmtBtns = Array.from(document.querySelectorAll('.fmt-btn[data-cmd]'));

  let saveTimer = null;
  let hasSynced = false;

  function bridge() {
    return window.aura || (typeof A !== 'undefined' ? A : null);
  }

  async function loadNote() {
    let loadedLocal = false;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const data = JSON.parse(raw);
        titleEl.value = data.title || '';
        editorEl.innerHTML = data.html || '';
        loadedLocal = !!(data.title || data.html);
        hasSynced = loadedLocal;
      }
    } catch (_) {}

    // Hydrate from Library if localStorage doesn't have this note yet (e.g. opened from Library).
    const b = bridge();
    if (!loadedLocal && b && typeof b.call === 'function') {
      try {
        const res = await b.call('lib:list', { kind: 'note' });
        const found = res && Array.isArray(res.saves)
          ? res.saves.find(s => s.noteId === noteId || s.id === noteId)
          : null;
        if (found) {
          titleEl.value = found.title === 'Untitled note' ? '' : (found.title || '');
          if (found.noteHtml) {
            editorEl.innerHTML = found.noteHtml;
          } else if (found.noteBody) {
            editorEl.textContent = found.noteBody;
          }
          hasSynced = true;
        }
      } catch (_) {}
    }

    syncTitle();
    bindCheckboxes();
    updateToolbarState();
  }

  function syncTitle() {
    if (titleEl.value.length > TITLE_MAX) titleEl.value = titleEl.value.slice(0, TITLE_MAX);
    const t = titleEl.value.trim().slice(0, TITLE_MAX) || 'Untitled note';
    crumbEl.textContent = t;
    document.title = t === 'Untitled note' ? 'Note' : t;
  }

  function plainTextFromEditor() {
    const lines = [];
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toLowerCase();
      if (tag === 'br') return '\n';
      if (node.classList && node.classList.contains('note-check')) {
        const cb = node.querySelector('input[type="checkbox"]');
        const span = node.querySelector('span');
        return (cb && cb.checked ? '☑ ' : '☐ ') + ((span ? span.textContent : node.textContent) || '').trim() + '\n';
      }
      if (tag === 'ul') {
        return Array.from(node.children).map(li => '• ' + walk(li).trim()).join('\n') + '\n';
      }
      if (tag === 'ol') {
        return Array.from(node.children).map((li, i) => (i + 1) + '. ' + walk(li).trim()).join('\n') + '\n';
      }
      const inner = Array.from(node.childNodes).map(walk).join('');
      if (tag === 'blockquote') return inner.trim().split('\n').map(l => '“' + l).join('\n') + '\n';
      if (['div', 'p', 'h2', 'li'].includes(tag)) return inner + (inner.endsWith('\n') ? '' : '\n');
      return inner;
    };
    const body = Array.from(editorEl.childNodes).map(walk).join('').replace(/\n{3,}/g, '\n\n').trim();
    if (body) lines.push(body);
    return lines.join('\n').trim();
  }

  function saveNow() {
    clearTimeout(saveTimer);
    try {
      const title = titleEl.value.trim().slice(0, TITLE_MAX);
      const html = editorEl.innerHTML;
      const text = plainTextFromEditor() || (editorEl.innerText || '').trim();
      const payload = { id: noteId, title, html, text, updatedAt: Date.now() };
      localStorage.setItem(KEY, JSON.stringify(payload));

      const b = bridge();
      if ((title || text || hasSynced) && b && typeof b.call === 'function') {
        hasSynced = true;
        b.call('lib:note-upsert', {
          noteId: payload.id,
          title: payload.title,
          html: payload.html,
          text: payload.text
        }).catch(() => {});
      }

      statusEl.textContent = 'Saved to Library';
      saveBtn.textContent = 'Saved';
      saveBtn.classList.add('saved');
      setTimeout(() => { saveBtn.classList.remove('saved'); }, 1100);
    } catch (_) {
      statusEl.textContent = 'Could not save locally';
    }
  }

  function scheduleSave() {
    statusEl.textContent = 'Saving…';
    saveBtn.textContent = 'Save';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 260);
  }

  function bindCheckboxes() {
    editorEl.querySelectorAll('.note-check input[type="checkbox"]').forEach(cb => {
      cb.onchange = () => {
        const row = cb.closest('.note-check');
        if (row) row.classList.toggle('done', cb.checked);
        scheduleSave();
      };
    });
  }

  function insertChecklist() {
    const row = document.createElement('div');
    row.className = 'note-check';
    row.setAttribute('contenteditable', 'false');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    const span = document.createElement('span');
    span.setAttribute('contenteditable', 'true');
    span.textContent = 'To-do item';
    row.appendChild(cb);
    row.appendChild(span);

    const sel = window.getSelection();
    if (sel && sel.rangeCount && editorEl.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(row);
    } else {
      editorEl.appendChild(row);
    }
    bindCheckboxes();
    const nextRange = document.createRange();
    nextRange.selectNodeContents(span);
    if (sel) { sel.removeAllRanges(); sel.addRange(nextRange); }
    scheduleSave();
  }

  function toggleInlineCode() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const parentCode = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('code');
    if (parentCode && editorEl.contains(parentCode)) {
      const txt = document.createTextNode(parentCode.textContent || '');
      parentCode.replaceWith(txt);
      const r = document.createRange();
      r.selectNodeContents(txt);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    const selected = range.toString();
    const code = document.createElement('code');
    code.textContent = selected || 'code';
    range.deleteContents();
    range.insertNode(code);
    const r = document.createRange();
    r.selectNodeContents(code);
    if (selected) r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  const linkPop = document.getElementById('linkPop');
  const linkInput = document.getElementById('linkInput');
  const linkApply = document.getElementById('linkApply');
  const linkCancel = document.getElementById('linkCancel');
  let savedRange = null;

  function openLinkPop(curHref) {
    const sel = window.getSelection();
    savedRange = (sel && sel.rangeCount) ? sel.getRangeAt(0).cloneRange() : null;
    linkInput.value = curHref || '';
    linkPop.hidden = false;
    setTimeout(() => { linkInput.focus(); linkInput.select(); }, 10);
  }
  function closeLinkPop() {
    linkPop.hidden = true;
    editorEl.focus();
  }
  function applyLinkPop() {
    let href = linkInput.value.trim();
    linkPop.hidden = true;
    editorEl.focus();
    if (savedRange) {
      const sel = window.getSelection();
      if (sel) { sel.removeAllRanges(); sel.addRange(savedRange); }
      savedRange = null;
    }
    if (!href) return;
    if (!/^[a-z]+:\/\//i.test(href) && !href.startsWith('mailto:')) href = 'https://' + href;
    document.execCommand('createLink', false, href);
    updateToolbarState();
    scheduleSave();
  }
  if (linkApply) linkApply.addEventListener('click', applyLinkPop);
  if (linkCancel) linkCancel.addEventListener('click', closeLinkPop);
  if (linkInput) linkInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyLinkPop(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeLinkPop(); }
  });

  function execFormat(cmd) {
    editorEl.focus();
    if (cmd === 'bold') document.execCommand('bold', false, null);
    else if (cmd === 'italic') document.execCommand('italic', false, null);
    else if (cmd === 'underline') document.execCommand('underline', false, null);
    else if (cmd === 'strike') document.execCommand('strikeThrough', false, null);
    else if (cmd === 'bullet') document.execCommand('insertUnorderedList', false, null);
    else if (cmd === 'ordered') document.execCommand('insertOrderedList', false, null);
    else if (cmd === 'heading') {
      const block = (document.queryCommandValue('formatBlock') || '').toLowerCase().replace(/[<>]/g, '');
      document.execCommand('formatBlock', false, block === 'h2' ? 'p' : 'h2');
    } else if (cmd === 'quote') {
      const block = (document.queryCommandValue('formatBlock') || '').toLowerCase().replace(/[<>]/g, '');
      document.execCommand('formatBlock', false, block === 'blockquote' ? 'p' : 'blockquote');
    } else if (cmd === 'code') {
      toggleInlineCode();
    } else if (cmd === 'check') {
      insertChecklist();
      updateToolbarState();
      return;
    } else if (cmd === 'link') {
      const sel = window.getSelection();
      const existingA = sel && sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('a');
      openLinkPop(existingA ? existingA.getAttribute('href') : '');
      return;
    }
    updateToolbarState();
    scheduleSave();
  }

  function updateToolbarState() {
    const sel = window.getSelection();
    const inEditor = sel && sel.anchorNode && editorEl.contains(sel.anchorNode);
    const block = inEditor ? (document.queryCommandValue('formatBlock') || '').toLowerCase().replace(/[<>]/g, '') : '';
    const el = inEditor ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
    const states = {
      heading: block === 'h2',
      bold: inEditor && document.queryCommandState('bold'),
      italic: inEditor && document.queryCommandState('italic'),
      underline: inEditor && document.queryCommandState('underline'),
      strike: inEditor && document.queryCommandState('strikeThrough'),
      bullet: inEditor && document.queryCommandState('insertUnorderedList'),
      ordered: inEditor && document.queryCommandState('insertOrderedList'),
      quote: block === 'blockquote',
      code: !!(el && el.closest('code') && editorEl.contains(el.closest('code'))),
      link: !!(el && el.closest('a') && editorEl.contains(el.closest('a')))
    };
    fmtBtns.forEach(btn => {
      const active = !!states[btn.dataset.cmd];
      btn.classList.toggle('on', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function buildCopyPayload() {
    const t = titleEl.value.trim();
    const plainBody = plainTextFromEditor();
    const plain = [t, plainBody].filter(Boolean).join('\n\n');
    const htmlTitle = t ? `<h1>${t.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</h1>` : '';
    const html = (htmlTitle + (editorEl.innerHTML || '')).trim();
    return { plain, html };
  }

  fmtBtns.forEach(btn => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => execFormat(btn.dataset.cmd));
  });

  editorEl.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); execFormat('bold'); }
    else if (k === 'i') { e.preventDefault(); execFormat('italic'); }
    else if (k === 'u') { e.preventDefault(); execFormat('underline'); }
    else if (k === 'k') { e.preventDefault(); execFormat('link'); }
    else if (e.shiftKey && e.key === '7') { e.preventDefault(); execFormat('ordered'); }
    else if (e.shiftKey && e.key === '8') { e.preventDefault(); execFormat('bullet'); }
  });

  document.addEventListener('selectionchange', updateToolbarState);
  editorEl.addEventListener('keyup', updateToolbarState);
  editorEl.addEventListener('mouseup', updateToolbarState);
  titleEl.addEventListener('input', () => { syncTitle(); scheduleSave(); });
  editorEl.addEventListener('input', scheduleSave);
  saveBtn.addEventListener('click', saveNow);

  copyNoteBtn.addEventListener('click', async () => {
    const { plain, html } = buildCopyPayload();
    if (!plain && !html) return;
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([plain], { type: 'text/plain' }),
            'text/html': new Blob([html || plain], { type: 'text/html' })
          })
        ]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
      const old = copyNoteBtn.textContent;
      copyNoteBtn.textContent = 'Copied!';
      setTimeout(() => { copyNoteBtn.textContent = old; }, 1200);
    } catch (_) {
      try {
        await navigator.clipboard.writeText(plain);
        const old = copyNoteBtn.textContent;
        copyNoteBtn.textContent = 'Copied!';
        setTimeout(() => { copyNoteBtn.textContent = old; }, 1200);
      } catch (__) {}
    }
  });

  newNoteBtn.addEventListener('click', () => {
    const nextId = 'n' + Date.now().toString(36);
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      const next = new URLSearchParams(location.search);
      next.set('id', nextId);
      location.href = location.pathname + '?' + next.toString();
    } else {
      location.href = 'aura://note/?id=' + nextId;
    }
  });

  loadNote();
})();
