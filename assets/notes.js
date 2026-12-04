// Własne notatki do fragmentów raportu: zaznacz tekst → „Dodaj notatkę”. Podświetlenia wracają po odświeżeniu.
// Zapis przez przekazane funkcje load/save (Firestore per użytkownik, z kopią w localStorage).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function textNodes(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('svg, script, style, .mini-quiz') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const out = []; let pos = 0, n;
  while ((n = w.nextNode())) { out.push({ node: n, start: pos }); pos += n.nodeValue.length; }
  return { nodes: out, text: out.map((x) => x.node.nodeValue).join('') };
}

function offsetOf(root, container, offset) {
  const { nodes } = textNodes(root);
  if (container.nodeType === Node.TEXT_NODE) {
    const f = nodes.find((x) => x.node === container);
    return f ? f.start + offset : null;
  }
  // kontener elementowy: policz od pierwszego tekstu po granicy
  const child = container.childNodes[offset];
  const probe = child || container;
  const w = document.createTreeWalker(probe, NodeFilter.SHOW_TEXT);
  const first = child ? w.nextNode() : null;
  if (first) { const f = nodes.find((x) => x.node === first); if (f) return f.start; }
  // koniec elementu: pozycja za ostatnim tekstem w kontenerze
  const last = [...nodes].reverse().find((x) => container.contains(x.node));
  return last ? last.start + last.node.nodeValue.length : null;
}

function wrapRange(root, start, end, id, cls = 'note-mark') {
  const { nodes } = textNodes(root);
  nodes.forEach(({ node, start: s }) => {
    const e = s + node.nodeValue.length;
    if (e <= start || s >= end) return;
    const a = Math.max(start, s) - s, b = Math.min(end, e) - s;
    let target = node;
    if (b < node.nodeValue.length) target.splitText(b);
    if (a > 0) target = target.splitText(a);
    if (!target.nodeValue.trim()) return;
    const m = document.createElement('mark');
    m.className = cls; m.dataset.nid = id;
    target.parentNode.insertBefore(m, target);
    m.appendChild(target);
  });
}

function locate(text, n) {
  if (text.substr(n.start, n.quote.length) === n.quote) return n.start;
  let i = -1, best = -1;
  while ((i = text.indexOf(n.quote, i + 1)) !== -1) {
    if (best < 0) best = i;
    if (n.prefix && text.slice(Math.max(0, i - n.prefix.length), i) === n.prefix) return i;
  }
  return best;
}

export function mountNotes(root, { load, save, goto, loadHl, saveHl }) {
  let notes = [];
  let hls = [];
  let pop = null;

  const bar = document.createElement('div');
  bar.className = 'note-pop'; bar.hidden = true;
  document.body.appendChild(bar);

  const clearMarks = () => {
    root.querySelectorAll('mark.note-mark, mark.hl-mark').forEach((m) => { const p = m.parentNode; while (m.firstChild) p.insertBefore(m.firstChild, m); m.remove(); p.normalize(); });
  };
  const paint = () => {
    clearMarks();
    const { text } = textNodes(root);
    hls.forEach((n) => { const s = locate(text, n); if (s >= 0) { n.start = s; wrapRange(root, s, s + n.quote.length, n.id, 'hl-mark'); } else n.lost = true; });
    notes.forEach((n) => { const s = locate(text, n); if (s >= 0) { n.start = s; wrapRange(root, s, s + n.quote.length, n.id); } else n.lost = true; });
  };
  const persistHl = async () => { try { await saveHl(hls.map(({ lost, ...n }) => n)); } catch (e) { console.warn('podkreślenia:', e); } };
  const persist = async () => { try { await save(notes.map(({ lost, ...n }) => n)); } catch (e) { console.warn('notatki:', e); } };
  const hide = () => { bar.hidden = true; pop = null; };

  const place = (rect) => {
    bar.hidden = false;
    const w = bar.offsetWidth, x = Math.min(Math.max(8, rect.left + rect.width / 2 - w / 2), innerWidth - w - 8);
    let y = rect.bottom + 8;
    if (y + bar.offsetHeight > innerHeight - 8) y = Math.max(8, rect.top - bar.offsetHeight - 8);
    bar.style.left = x + 'px'; bar.style.top = y + 'px';
  };

  function editor(note, rect, isNew, hlId) {
    pop = note.id;
    bar.innerHTML = `<div class="np-quote">${esc(note.quote.length > 140 ? note.quote.slice(0, 140) + '…' : note.quote)}</div>
      <textarea placeholder="Twoja notatka…" rows="3">${esc(note.note || '')}</textarea>
      <div class="np-actions"><button class="primary small" data-save>Zapisz</button><button class="ghost small" data-cancel>Anuluj</button>${isNew ? '' : '<button class="ghost small danger" data-del>Usuń</button>'}${hlId ? '<button class="ghost small" data-unhl>Usuń podkreślenie</button>' : ''}</div>`;
    place(rect);
    const ta = bar.querySelector('textarea'); ta.focus();
    bar.querySelector('[data-cancel]').onclick = hide;
    bar.querySelector('[data-save]').onclick = () => {
      note.note = ta.value.trim();
      if (isNew) notes.push(note);
      hide(); paint(); persist(); renderList();
    };
    const u = bar.querySelector('[data-unhl]');
    if (u) u.onclick = () => { hls = hls.filter((n) => n.id !== hlId); hide(); paint(); persistHl(); };
    const d = bar.querySelector('[data-del]');
    if (d) d.onclick = () => { notes = notes.filter((n) => n.id !== note.id); hide(); paint(); persist(); renderList(); };
  }

  function offer(range) {
    const text = textNodes(root).text;
    const s = offsetOf(root, range.startContainer, range.startOffset), e = offsetOf(root, range.endContainer, range.endOffset);
    if (s == null || e == null || e <= s) return;
    const quote = text.slice(s, e);
    if (!quote.trim()) return;
    const note = { id: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), quote, prefix: text.slice(Math.max(0, s - 30), s), start: s, note: '', at: Date.now() };
    const rect = range.getBoundingClientRect();
    bar.innerHTML = '<button class="primary small" data-add>✎ Dodaj notatkę</button>' + (saveHl ? ' <button class="ghost small" data-hl>🖍 Podkreśl</button>' : '');
    place(rect);
    bar.querySelector('[data-add]').onclick = () => editor(note, rect, true);
    const hb = bar.querySelector('[data-hl]');
    if (hb) hb.onclick = () => {
      hls.push({ id: 'h' + note.id.slice(1), quote: note.quote, prefix: note.prefix, start: note.start, at: note.at });
      getSelection().removeAllRanges(); hide(); paint(); persistHl();
    };
  }

  const onSel = () => {
    if (pop) return;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { if (!pop) hide(); return; }
    const r = sel.getRangeAt(0);
    if (!root.contains(r.commonAncestorContainer)) return;
    offer(r);
  };
  root.addEventListener('mouseup', () => setTimeout(onSel, 10));
  root.addEventListener('touchend', () => setTimeout(onSel, 300));
  document.addEventListener('selectionchange', () => { if (!pop && getSelection()?.isCollapsed) hide(); });
  document.addEventListener('mousedown', (e) => { if (!bar.hidden && !bar.contains(e.target) && !e.target.closest('mark.note-mark, mark.hl-mark')) hide(); });

  root.addEventListener('click', (e) => {
    const m = e.target.closest('mark.note-mark, mark.hl-mark');
    if (!m || !getSelection().isCollapsed) return;
    const h = e.target.closest('mark.hl-mark');
    if (m.classList.contains('note-mark')) {
      const n = notes.find((x) => x.id === m.dataset.nid);
      if (n) editor(n, m.getBoundingClientRect(), false, h?.dataset.nid);
      return;
    }
    const id = m.dataset.nid, rect = m.getBoundingClientRect();
    pop = id;
    bar.innerHTML = '<button class="ghost small danger" data-unhl>Usuń podkreślenie</button>';
    place(rect);
    bar.querySelector('[data-unhl]').onclick = () => { hls = hls.filter((x) => x.id !== id); hide(); paint(); persistHl(); };
  });

  // lista notatek pod raportem
  const list = document.createElement('div');
  list.className = 'notes-list';
  root.parentNode.insertBefore(list, root.nextSibling);
  function renderList() {
    if (!notes.length) { list.innerHTML = '<p class="note-hint">Zaznacz fragment raportu, aby dodać własną notatkę lub go podkreślić. Notatki są widoczne tylko dla Ciebie.</p>'; return; }
    list.innerHTML = '<h3>Moje notatki</h3>' + notes.map((n) => `<div class="note-item" data-nid="${n.id}"><blockquote>${esc(n.quote.length > 200 ? n.quote.slice(0, 200) + '…' : n.quote)}</blockquote>${n.note ? `<p>${esc(n.note)}</p>` : ''}</div>`).join('');
    list.querySelectorAll('.note-item').forEach((el) => {
      el.onclick = () => { const m = root.querySelector(`mark[data-nid="${el.dataset.nid}"]`); if (m) { m.scrollIntoView({ behavior: 'smooth', block: 'center' }); m.classList.add('flash'); setTimeout(() => m.classList.remove('flash'), 1400); } };
    });
  }

  renderList();
  Promise.resolve(loadHl ? loadHl() : []).catch(() => []).then((h) => { hls = Array.isArray(h) ? h : []; }).then(() => load()).then((n) => { notes = Array.isArray(n) ? n : []; paint(); renderList();
    if (goto) { const m = root.querySelector(`mark[data-nid="${goto}"]`); if (m) setTimeout(() => { m.scrollIntoView({ behavior: 'smooth', block: 'center' }); m.classList.add('flash'); setTimeout(() => m.classList.remove('flash'), 1800); }, 400); }
  }).catch(() => {});
}
