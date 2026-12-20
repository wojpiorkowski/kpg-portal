// Egzamin próbny i ściąga przedmiotu – oba widoki budowane w przeglądarce z odszyfrowanych lekcji.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const fmtTime = (s) => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0'); };

async function loadAll(subject, loadLesson) {
  const ready = subject.lessons.filter((l) => l.ready);
  const out = [];
  for (const l of ready) {
    try { out.push({ l, data: await loadLesson(l) }); } catch (e) { /* pomijamy lekcję, której nie da się wczytać */ }
  }
  return out;
}

// ---------- egzamin próbny ----------
export async function mountExam(el, { subject, loadLesson, store }) {
  el.innerHTML = '<div class="loading">Odszyfrowuję pytania…</div>';
  const lessons = (await loadAll(subject, loadLesson)).filter((x) => x.data.quiz?.length);
  if (!lessons.length) { el.innerHTML = '<p class="muted">Ten przedmiot nie ma jeszcze testów do egzaminu.</p>'; return; }
  const histKey = `exam:${subject.id}`;

  const setup = () => {
    const total = lessons.reduce((a, x) => a + x.data.quiz.length, 0);
    const hist = store.get(histKey, []);
    el.innerHTML = `
      <section class="exam-setup">
        <p>Pytania są losowane z testów wybranych lekcji, kolejność odpowiedzi jest mieszana. Pytania są wielokrotnego wyboru (poprawnych odpowiedzi może być jedna lub kilka); pytanie liczy się, gdy zaznaczysz dokładnie wszystkie poprawne. Podpowiedzi i wyjaśnienia widać dopiero po zakończeniu.</p>
        <fieldset class="exam-lessons"><legend>Zakres</legend>
          ${lessons.map((x) => `<label><input type="checkbox" value="${x.l.n}" checked> Lekcja ${x.l.n}: ${esc(x.l.title)} <small class="muted">(${x.data.quiz.length} pyt.)</small></label>`).join('')}
        </fieldset>
        <div class="exam-row">
          <label>Liczba pytań <select id="ex-n">${[10, 20, 30, 40, 60].filter((n) => n < total).map((n) => `<option value="${n}" ${n === 30 ? 'selected' : ''}>${n}</option>`).join('')}<option value="all">wszystkie (${total})</option></select></label>
          <label>Czas na pytanie <select id="ex-t"><option value="0.75">45 s</option><option value="1" selected>1 min</option><option value="1.5">1,5 min</option><option value="0">bez limitu</option></select></label>
          <button class="primary" id="ex-start">Rozpocznij egzamin</button>
        </div>
        ${hist.length ? `<h3>Poprzednie podejścia</h3><ul class="exam-hist">${hist.map((h) => `<li>${new Date(h.at).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' })} · <strong>${h.score}/${h.total}</strong> (${Math.round(h.score / h.total * 100)}%) · ${fmtTime(h.used)}</li>`).join('')}</ul>` : ''}
      </section>`;
    $('#ex-start', el).onclick = () => {
      const chosen = new Set([...el.querySelectorAll('.exam-lessons input:checked')].map((i) => +i.value));
      let pool = [];
      lessons.filter((x) => chosen.has(x.l.n)).forEach((x) => x.data.quiz.forEach((q) => pool.push({ ...q, lesson: x.l.n })));
      if (!pool.length) return;
      const nv = $('#ex-n', el).value;
      const n = nv === 'all' ? pool.length : Math.min(+nv, pool.length);
      const qs = shuffle(pool).slice(0, n).map((q) => ({ ...q, answerOptions: shuffle(q.answerOptions) }));
      run(qs, Math.round(+$('#ex-t', el).value * 60 * n));
    };
  };

  const run = (qs, limit) => {
    const picks = qs.map(() => new Set());
    const started = Date.now();
    let timer = null, finished = false;
    el.innerHTML = `
      <div class="exam-bar"><span id="ex-clock" class="exam-clock">${limit ? fmtTime(limit) : '∞'}</span><span id="ex-prog" class="muted"></span><button class="primary small" id="ex-finish">Zakończ egzamin</button></div>
      ${qs.map((q, qi) => `<div class="q" data-q="${qi}"><p class="q-text"><span class="qn">${qi + 1}.</span>${esc(q.question)}</p><p class="q-meta">Zaznacz wszystkie poprawne odpowiedzi</p><div class="opts">${q.answerOptions.map((o, oi) => `<button class="opt" data-o="${oi}" aria-pressed="false">${esc(o.text)}</button>`).join('')}</div></div>`).join('')}
      <div class="exam-bar"><button class="primary" id="ex-finish2">Zakończ egzamin</button></div>`;
    const prog = () => { $('#ex-prog', el).textContent = `Odpowiedzi: ${picks.filter((p) => p.size).length} / ${qs.length}`; };
    prog();
    el.onclick = (ev) => {
      const b = ev.target.closest('.opt');
      if (!b || finished) return;
      const qi = +b.closest('.q').dataset.q, oi = +b.dataset.o;
      if (picks[qi].has(oi)) picks[qi].delete(oi); else picks[qi].add(oi);
      b.classList.toggle('picked', picks[qi].has(oi));
      b.setAttribute('aria-pressed', picks[qi].has(oi));
      prog();
    };
    const finish = (auto) => {
      if (finished) return;
      const unanswered = picks.filter((p) => !p.size).length;
      if (!auto && unanswered && !confirm(`Masz ${unanswered} bez odpowiedzi. Zakończyć egzamin?`)) return;
      finished = true; clearInterval(timer); el.onclick = null;
      result(qs, picks, Math.round((Date.now() - started) / 1000), auto);
    };
    $('#ex-finish', el).onclick = () => finish(false);
    $('#ex-finish2', el).onclick = () => finish(false);
    if (limit) {
      timer = setInterval(() => {
        if (!el.isConnected || !$('#ex-clock', el)) { clearInterval(timer); return; }
        const left = limit - Math.round((Date.now() - started) / 1000);
        const c = $('#ex-clock', el);
        c.textContent = fmtTime(left);
        c.classList.toggle('low', left <= 60);
        if (left <= 0) finish(true);
      }, 500);
    }
  };

  const result = (qs, picks, used, auto) => {
    const ok = qs.map((q, qi) => q.answerOptions.every((o, i) => !!o.isCorrect === picks[qi].has(i)));
    const score = ok.filter(Boolean).length;
    const pct = Math.round(score / qs.length * 100);
    const hist = store.get(histKey, []);
    store.set(histKey, [{ at: Date.now(), score, total: qs.length, used }, ...hist].slice(0, 8));
    const byLesson = {};
    qs.forEach((q, i) => { const r = byLesson[q.lesson] || (byLesson[q.lesson] = { ok: 0, n: 0 }); r.n++; if (ok[i]) r.ok++; });
    const title = (n) => lessons.find((x) => x.l.n === n)?.l.title || '';
    const verdict = pct >= 80 ? 'Bardzo dobrze, jesteś gotowy/a na egzamin.' : pct >= 60 ? 'Całkiem nieźle, ale wróć do lekcji z najsłabszym wynikiem.' : 'Warto jeszcze raz przerobić raporty i testy.';
    const wrongIdx = ok.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
    el.innerHTML = `
      <div class="score"><strong>${score} / ${qs.length}</strong><span>${pct}% · czas ${fmtTime(used)}${auto ? ' (upłynął limit czasu)' : ''}. ${verdict}</span></div>
      <h3>Wynik według lekcji</h3>
      <ul class="exam-bylesson">${Object.keys(byLesson).sort((a, b) => a - b).map((n) => `<li><a href="#/${subject.id}/${n}">Lekcja ${n}: ${esc(title(+n))}</a> <strong>${byLesson[n].ok}/${byLesson[n].n}</strong></li>`).join('')}</ul>
      <div class="figure-actions"><button class="primary" id="ex-again">Nowy egzamin</button>${wrongIdx.length ? `<button class="ghost" id="ex-wrong">Powtórz tylko błędne (${wrongIdx.length})</button>` : ''}</div>
      <h3>Przegląd odpowiedzi</h3>
      ${qs.map((q, qi) => `<div class="q ${ok[qi] ? 'q-ok' : 'q-bad'}"><p class="q-text"><span class="qn">${qi + 1}.</span>${esc(q.question)} ${ok[qi] ? '<span class="tag ok">dobrze</span>' : '<span class="tag bad">błąd</span>'}</p>
        <div class="opts">${q.answerOptions.map((o, oi) => `<div class="opt ${o.isCorrect ? 'correct' : ''} ${picks[qi].has(oi) && !o.isCorrect ? 'wrong' : ''}">${picks[qi].has(oi) ? '☑ ' : '☐ '}${esc(o.text)}${o.rationale && (o.isCorrect || picks[qi].has(oi)) ? `<span class="why">${esc(o.rationale)}</span>` : ''}</div>`).join('')}</div>
        ${q.hint && !ok[qi] ? `<div class="hint">${esc(q.hint)}</div>` : ''}
        <p class="muted"><a href="#/${subject.id}/${q.lesson}">Lekcja ${q.lesson}</a></p></div>`).join('')}`;
    $('#ex-again', el).onclick = setup;
    const w = $('#ex-wrong', el);
    if (w) w.onclick = () => run(wrongIdx.map((i) => ({ ...qs[i], answerOptions: shuffle(qs[i].answerOptions) })), 0);
    window.scrollTo(0, 0);
  };

  setup();
}

// ---------- ściąga ----------
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s);
const SRC = '(?:\\s+(?:ust\\.|pkt|§)\\s*\\d+[a-z]?)*(?:\\s+(?:Konstytucji(?:\\s+RP)?|k\\.[a-zć.]+|ustawy[^,.;:()]{0,40}|u\\.[a-zćśóż.\\s]{0,30}))?';
const ARTRE = new RegExp('\\b[Aa]rt\\.\\s*\\d+[a-z]?' + SRC, 'g');
const TERMRE = /\d+\s*(?:dni|dzień|dnia|miesi\w+|tygod\w+|lat\w*|roku|rok)\b/i;

function digest(l, data) {
  const doc = new DOMParser().parseFromString(data.report_html || '', 'text/html');
  doc.querySelectorAll('.mini-quiz, figure, svg, button').forEach((n) => n.remove());
  const heads = [...doc.querySelectorAll('h2, h3')].map((h) => h.textContent.trim().replace(/^\d+[.)]\s*/, '')).filter((t) => t && !/^(komiks|test|raport)/i.test(t) && t.length < 140);
  const text = doc.body.textContent.replace(/\s+/g, ' ');
  const terms = []; const seen = new Set();
  doc.querySelectorAll('strong, b').forEach((n) => {
    const t = n.textContent.trim().replace(/[:;,.]+$/, '');
    const k = t.toLowerCase();
    if (t.length < 4 || t.length > 60 || t.split(' ').length > 7 || seen.has(k) || /^(nie|tak|uwaga|przykład)/i.test(t)) return;
    seen.add(k); terms.push(t);
  });
  const arts = []; const sa = new Set();
  for (const m of text.matchAll(ARTRE)) { const t = m[0].replace(/\s+/g, ' ').trim().replace(/[,;.]$/, ''); const k = t.toLowerCase(); if (!sa.has(k)) { sa.add(k); arts.push(t); } }
  const dl = [];
  text.split(/(?<=[.!?])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ])/).forEach((s) => { if (TERMRE.test(s) && s.length > 30 && dl.length < 5) dl.push(clip(s.trim(), 230)); });
  // pułapki: uzasadnienia błędnych odpowiedzi z testu (najczęściej to coś, co łatwo pomylić)
  const traps = [];
  (data.quiz || []).forEach((q) => {
    const bad = q.answerOptions.find((o) => !o.isCorrect && o.rationale);
    if (bad && traps.length < 5) traps.push({ q: clip(q.question, 140), why: clip(bad.rationale.split(/(?<=[.!?])\s/)[0], 240) });
  });
  const facts = (data.quiz || []).map((q) => q.answerOptions.find((o) => o.isCorrect && o.rationale)?.rationale).filter(Boolean).slice(0, 4).map((r) => clip(r.split(/(?<=[.!?])\s/)[0], 240));
  return { l, heads, terms: terms.slice(0, 14), arts: arts.slice(0, 14), dl, traps, facts };
}

export async function mountCheatsheet(el, { subject, loadLesson }) {
  el.innerHTML = '<div class="loading">Składam ściągę…</div>';
  const all = (await loadAll(subject, loadLesson)).map((x) => digest(x.l, x.data));
  if (!all.length) { el.innerHTML = '<p class="muted">Brak gotowych lekcji.</p>'; return; }
  const draw = () => {
    const off = new Set([...el.querySelectorAll('.cs-pick input:not(:checked)')].map((i) => +i.value));
    const mode = el.dataset.mode || 'full';
    const list = all.filter((d) => !off.has(d.l.n));
    const sec = (title, items, cls = '') => (items.length ? `<h4>${title}</h4><ul class="${cls}">${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '');
    $('#cs-body', el).innerHTML = list.map((d) => `
      <article class="cs-lesson"><h3><span>${d.l.n}</span>${esc(d.l.title)}</h3>
        ${d.heads.length ? `<p class="cs-heads">${d.heads.map(esc).join(' · ')}</p>` : ''}
        ${d.terms.length ? `<h4>Pojęcia</h4><p class="cs-chips">${d.terms.map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
        ${d.arts.length ? `<h4>Przepisy</h4><p class="cs-chips art">${d.arts.map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
        ${sec('Terminy i liczby', d.dl.map(esc))}
        ${mode === 'full' ? sec('Do zapamiętania', d.facts.map(esc)) : ''}
        ${sec('Pułapki z testów', d.traps.map((t) => `<em>${esc(t.q)}</em> ${esc(t.why)}`), 'cs-traps')}
      </article>`).join('');
  };
  el.innerHTML = `
    <div class="cs-tools no-print">
      <p class="muted">Ściąga jest składana automatycznie z raportów i testów lekcji: pojęcia pogrubione w raportach, powołane przepisy, terminy oraz uzasadnienia najczęstszych błędnych odpowiedzi. Przed egzaminem przeczytaj ją, a szczegóły sprawdź w lekcjach.</p>
      <fieldset class="cs-pick"><legend>Lekcje</legend>${all.map((d) => `<label><input type="checkbox" value="${d.l.n}" checked> ${d.l.n}</label>`).join('')}</fieldset>
      <label>Wersja <select id="cs-mode"><option value="full">pełna</option><option value="short">skrócona (bez „Do zapamiętania”)</option></select></label>
      <button class="primary" id="cs-print">Drukuj / zapisz jako PDF</button>
    </div>
    <div id="cs-body" class="cs-body"></div>`;
  draw();
  el.addEventListener('change', (e) => { if (e.target.id === 'cs-mode') el.dataset.mode = e.target.value; draw(); });
  $('#cs-print', el).onclick = () => window.print();
}
