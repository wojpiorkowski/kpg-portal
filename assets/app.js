// Portal KPG: logowanie Google (Firebase), odczyt zaszyfrowanych materiałów i widoki.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, getDocs, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import { mountNotes } from './notes.js';

{
  const $ = (sel, el = document) => el.querySelector(sel);
  const view = $('#view');
  const state = { key: null, catalog: null, user: null, role: null, urls: new Map() };
  const fbApp = initializeApp(firebaseConfig);
  const auth = getAuth(fbApp);
  const db = getFirestore(fbApp);
  const KPG = window.KPG;

  // ---------- pamięć postępów (tylko wygoda; działa też bez niej) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('kpg:' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('kpg:' + k, JSON.stringify(v)); } catch (e) { /* nic */ } },
  };

  // ---------- pobieranie i odszyfrowanie ----------
  async function fetchBin(name) {
    const r = await fetch('data/enc/' + name, { cache: 'no-cache' });
    if (!r.ok) throw new Error('Brak pliku ' + name);
    return r.arrayBuffer();
  }
  async function decryptFile(rel) {
    const name = state.catalog.files[rel];
    if (!name) throw new Error('Brak materiału: ' + rel);
    return KPG.decrypt(state.key, await fetchBin(name));
  }
  async function loadJSON(rel) {
    return JSON.parse(new TextDecoder().decode(await decryptFile(rel)));
  }
  const MIME = { m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
  async function blobUrl(rel) {
    if (state.urls.has(rel)) return state.urls.get(rel);
    const ext = rel.split('.').pop().toLowerCase();
    const url = URL.createObjectURL(new Blob([await decryptFile(rel)], { type: MIME[ext] || 'application/octet-stream' }));
    state.urls.set(rel, url);
    return url;
  }
  const has = (rel) => !!(state.catalog && state.catalog.files[rel]);

  // ---------- logowanie ----------
  const emailOf = (u) => (u?.email || '').toLowerCase();

  function showLogin(msg, isError, signedIn) {
    $('#unlock').hidden = false;
    view.innerHTML = '';
    $('#crumbs').innerHTML = '';
    ['#logout', '#who', '#admin-link'].forEach((s) => { $(s).hidden = true; });
    $('#unlock-msg').textContent = msg || 'Zaloguj się kontem Google, aby otworzyć materiały.';
    $('#unlock-error').textContent = isError ? isError : '';
    $('#login-btn').hidden = !!signedIn;
    $('#switch-btn').hidden = !signedIn;
  }

  async function login() {
    $('#unlock-error').textContent = '';
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (e?.code !== 'auth/popup-closed-by-user' && e?.code !== 'auth/cancelled-popup-request') {
        $('#unlock-error').textContent = 'Logowanie nie powiodło się. Spróbuj ponownie.';
      }
    }
  }
  $('#login-btn').onclick = login;
  $('#switch-btn').onclick = async () => { await signOut(auth); login(); };
  $('#logout').onclick = () => signOut(auth);

  onAuthStateChanged(auth, async (user) => {
    state.key = null; state.catalog = null; state.user = user; state.role = null;
    state.urls.forEach((u) => URL.revokeObjectURL(u)); state.urls.clear();
    if (!user) return showLogin();
    $('#unlock').hidden = true;
    view.innerHTML = '<div class="loading">Sprawdzam dostęp…</div>';
    const email = emailOf(user);
    try {
      const me = await getDoc(doc(db, 'users', email));
      if (!me.exists()) throw new Error('no-access');
      state.role = me.data().role;
      const secret = await getDoc(doc(db, 'secrets', 'content'));
      state.key = await KPG.importPrivate(secret.data().pkcs8);
      const buf = await fetchBin('catalog.bin');
      state.catalog = JSON.parse(new TextDecoder().decode(await KPG.decrypt(state.key, buf)));
    } catch (e) {
      return showLogin(`Konto ${email} nie ma dostępu do portalu. Poproś administratora o dodanie.`, '', true);
    }
    $('#who').textContent = email; $('#who').hidden = false;
    $('#logout').hidden = false;
    $('#admin-link').hidden = state.role !== 'admin';
    route();
  });

  // ---------- pomocnicze ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const lessonDir = (sid, n) => `${sid}/lekcja-${pad(n)}`;
  function crumbs(parts) {
    $('#crumbs').innerHTML = parts.map((p) => (p.href ? `<a href="${p.href}">${esc(p.label)}</a>` : `<span>${esc(p.label)}</span>`)).join('<span class="sep">/</span>');
  }
  function lessonProgress(sid, n) { return store.get(`done:${sid}:${n}`, null); }
  // Postęp w lekcji: raport przeczytany + fiszki opanowane + test (każdy po 1/3)
  function lessonStats(sid, n) {
    const read = store.get(`read:${sid}:${n}`, false);
    const fc = store.get(`fc:${sid}:${n}`, []).length;
    const fct = store.get(`fct:${sid}:${n}`, 0);
    const q = lessonProgress(sid, n);
    const parts = [read ? 1 : 0, fct ? Math.min(1, fc / fct) : 0, q ? q.score / q.total : 0];
    return { read, fc, fct, q, pct: Math.round((parts[0] + parts[1] + parts[2]) / 3 * 100) };
  }
  function subjectPct(sc) {
    const total = sc.lessons.length || 10;
    return Math.round(sc.lessons.filter((l) => l.ready).reduce((a, l) => a + lessonStats(sc.id, l.n).pct, 0) / total);
  }

  // ---------- router ----------
  window.addEventListener('hashchange', () => state.catalog && route());
  function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    window.scrollTo(0, 0);
    if (parts.length === 0) return renderHome();
    if (parts[0] === 'admin') return state.role === 'admin' ? renderAdmin() : renderHome();
    const subject = state.catalog.subjects.find((s) => s.id === parts[0]);
    if (!subject) return renderHome();
    if (parts.length === 1) return renderSubject(subject);
    const lesson = subject.lessons.find((l) => String(l.n) === parts[1]);
    if (!lesson || !lesson.ready) return renderSubject(subject);
    return renderLesson(subject, lesson);
  }

  // ---------- strona główna ----------
  function renderHome() {
    crumbs([]);
    document.title = 'Portal KPG';
    const cards = state.catalog.subjects.map((s) => {
      const ready = s.lessons.filter((l) => l.ready).length;
      const done = s.lessons.filter((l) => lessonStats(s.id, l.n).pct >= 100).length;
      const total = s.lessons.length || 10;
      const pct = subjectPct(s);
      if (!ready) {
        return `<div class="card soon"><h3>${esc(s.name)}</h3><div class="meta">Lekcje w przygotowaniu</div></div>`;
      }
      return `<a class="card" href="#/${s.id}">
        <h3>${esc(s.name)}</h3>
        <div class="meta">${ready} z ${total} lekcji gotowych · ukończone: ${done} · postęp ${pct}%</div>
        <div class="progress"><span style="width:${pct}%"></span></div>
      </a>`;
    }).join('');
    view.innerHTML = `
      <section class="hero">
        <div class="eyebrow">Konsulting Prawny i Gospodarczy · semestr I</div>
        <h1>Twoje lekcje</h1>
        <p>Każdy przedmiot podzielony na tematy. W lekcji: raport do czytania, podsumowanie audio, infografika, prezentacja, fiszki i test na koniec. Wszystko z Twoich notesów NotebookLM.</p>
      </section>
      <div class="grid">${cards}</div>`;
  }

  // ---------- przedmiot ----------
  async function renderSubject(s) {
    crumbs([{ label: s.name }]);
    document.title = s.name + ' · Portal KPG';
    const items = s.lessons.map((l) => {
      const st = lessonStats(s.id, l.n);
      const done = st.pct >= 100;
      const chips = l.ready ? `<span class="tag ${st.read ? 'ok' : ''}">raport ${st.read ? '✓' : '–'}</span><span class="tag ${st.fct && st.fc >= st.fct ? 'ok' : ''}">fiszki ${st.fct ? st.fc + '/' + st.fct : '–'}</span><span class="tag ${st.q ? 'ok' : ''}">test ${st.q ? st.q.score + '/' + st.q.total : '–'}</span>` : '';
      const bar = l.ready ? `<div class="progress thin"><span style="width:${st.pct}%"></span></div>` : '';
      const inner = `<span class="num">${l.n}</span><div><h3>${esc(l.title)}${l.ready ? '' : '<span class="tag">wkrótce</span>'}</h3><p>${esc(l.scope || '')}</p>${l.ready ? `<div class="chips">${chips}</div>${bar}` : ''}</div>`;
      return `<li class="lesson-item ${done ? 'done' : ''}">${l.ready ? `<a href="#/${s.id}/${l.n}">${inner}</a>` : `<div class="locked">${inner}</div>`}</li>`;
    }).join('');
    const mindRel = `${s.id}/mindmap.png`;
    view.innerHTML = `
      <section class="hero">
        <div class="eyebrow">Przedmiot</div>
        <h1>${esc(s.name)}</h1>
        ${s.info ? `<p>${esc(s.info)}</p>` : ''}
        <div class="subject-progress"><div class="progress"><span style="width:${subjectPct(s)}%"></span></div><span class="muted">Postęp w przedmiocie: ${subjectPct(s)}%</span></div>
      </section>
      ${has(mindRel) ? `<section class="block"><h2 class="block-title"><span class="icon">◎</span>Mapa myśli przedmiotu</h2><div class="figure" id="mindmap"><div class="loading">Odszyfrowuję…</div></div></section>` : ''}
      <ol class="lesson-list">${items}</ol>`;
    if (has(mindRel)) mountImage($('#mindmap'), mindRel, 'Mapa myśli: ' + s.name);
  }

  async function mountImage(el, rel, alt) {
    try {
      const url = await blobUrl(rel);
      el.innerHTML = `<img src="${url}" alt="${esc(alt)}"><div class="figure-actions"><button class="ghost small" data-zoom>Powiększ</button><a class="ghost small" href="${url}" download="${esc(rel.split('/').pop())}">Pobierz</a></div>`;
      const open = () => {
        const lb = document.createElement('div');
        lb.className = 'lightbox';
        lb.innerHTML = `<img src="${url}" alt="">`;
        lb.onclick = () => lb.remove();
        document.body.appendChild(lb);
      };
      el.querySelector('img').onclick = open;
      el.querySelector('[data-zoom]').onclick = open;
    } catch (e) { el.innerHTML = '<p class="error">Nie udało się wczytać obrazu.</p>'; }
  }

  // ---------- lekcja ----------
  async function renderLesson(s, l) {
    crumbs([{ label: s.name, href: '#/' + s.id }, { label: 'Lekcja ' + l.n }]);
    document.title = `Lekcja ${l.n}: ${l.title} · Portal KPG`;
    view.innerHTML = '<div class="loading">Odszyfrowuję lekcję…</div>';
    const dir = lessonDir(s.id, l.n);
    let data;
    try { data = await loadJSON(dir + '/lesson.json'); } catch (e) {
      view.innerHTML = '<p class="error">Nie udało się wczytać lekcji.</p>'; return;
    }
    store.set(`seen:${s.id}:${l.n}`, Date.now());
    const f = (name) => (name && has(`${dir}/${name}`) ? `${dir}/${name}` : null);
    const audio = f(data.audio), slides = f(data.slides), info = f(data.infographic);
    const sections = [
      info && ['infografika', 'Infografika'],
      audio && ['audio', 'Podsumowanie audio'],
      data.report_html && ['raport', 'Raport'],
      slides && ['prezentacja', 'Prezentacja'],
      data.flashcards?.length && ['fiszki', 'Fiszki'],
      data.quiz?.length && ['test', 'Test sprawdzający'],
    ].filter(Boolean);
    const idx = s.lessons.findIndex((x) => x.n === l.n);
    const prev = s.lessons.slice(0, idx).reverse().find((x) => x.ready);
    const next = s.lessons.slice(idx + 1).find((x) => x.ready);

    view.innerHTML = `
      <header class="lesson-head">
        <div class="eyebrow">${esc(s.name)} · Lekcja ${l.n}</div>
        <h1>${esc(l.title)}</h1>
        ${l.scope ? `<p class="scope">${esc(l.scope)}</p>` : ''}
      </header>
      <div class="lesson-layout">
        <div>
          ${info ? `<section class="block" id="infografika"><h2 class="block-title"><span class="icon">▦</span>Infografika</h2><div class="figure" id="info-slot"><div class="loading">Odszyfrowuję…</div></div></section>` : ''}
          ${audio ? `<section class="block" id="audio"><h2 class="block-title"><span class="icon">♪</span>Podsumowanie audio</h2><div id="audio-slot" class="loading">Odszyfrowuję nagranie…</div></section>` : ''}
          ${data.report_html ? `<section class="block" id="raport"><h2 class="block-title"><span class="icon">¶</span>Raport</h2><article class="report">${data.report_html}</article><div id="read-end" class="read-end"></div></section>` : ''}
          ${slides ? `<section class="block" id="prezentacja"><h2 class="block-title"><span class="icon">▭</span>Prezentacja</h2><div id="slides-slot" class="loading">Odszyfrowuję…</div></section>` : ''}
          ${data.flashcards?.length ? `<section class="block" id="fiszki"><h2 class="block-title"><span class="icon">⇄</span>Fiszki</h2><div id="fc-slot"></div></section>` : ''}
          ${data.quiz?.length ? `<section class="block" id="test"><h2 class="block-title"><span class="icon">✓</span>Test sprawdzający</h2><div id="quiz-slot"></div></section>` : ''}
          <nav class="lesson-nav">
            ${prev ? `<a href="#/${s.id}/${prev.n}"><small>← Lekcja ${prev.n}</small>${esc(prev.title)}</a>` : '<span></span>'}
            ${next ? `<a class="next" href="#/${s.id}/${next.n}"><small>Lekcja ${next.n} →</small>${esc(next.title)}</a>` : `<a class="next" href="#/${s.id}"><small>Koniec →</small>Wszystkie lekcje</a>`}
          </nav>
        </div>
        <aside class="toc"><ol>${sections.map(([id, label]) => `<li><a href="javascript:void 0" data-go="${id}">${label}</a></li>`).join('')}</ol></aside>
      </div>`;
    view.querySelectorAll('[data-go]').forEach((a) => {
      a.onclick = () => document.getElementById(a.dataset.go)?.scrollIntoView({ behavior: 'smooth' });
    });

    const endEl = $('#read-end');
    if (endEl && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { store.set(`read:${s.id}:${l.n}`, true); io.disconnect(); } });
      io.observe(endEl);
    }
    const reportEl = $('.report');
    if (reportEl) {
      const nid = `${s.id}_${l.n}`, me = emailOf(state.user);
      const ref = () => doc(db, 'notes', me, 'lessons', nid);
      mountNotes(reportEl, {
        async load() {
          try { const d = await getDoc(ref()); if (d.exists()) { const items = d.data().items || []; store.set('notes:' + nid, items); return items; } return store.get('notes:' + nid, []); }
          catch (e) { return store.get('notes:' + nid, []); }
        },
        async save(items) {
          store.set('notes:' + nid, items);
          await setDoc(ref(), { items, updatedAt: serverTimestamp() });
        },
      });
    }
    if (data.flashcards?.length) mountFlashcards($('#fc-slot'), data.flashcards, `${s.id}:${l.n}`);
    if (data.quiz?.length) mountQuiz($('#quiz-slot'), data.quiz, s.id, l.n);
    if (info) mountImage($('#info-slot'), info, 'Infografika: ' + l.title);
    if (audio) blobUrl(audio).then((url) => {
      $('#audio-slot').outerHTML = `<audio controls preload="metadata" src="${url}"></audio><div class="figure-actions"><a class="ghost small" href="${url}" download="lekcja-${pad(l.n)}-audio.${audio.split('.').pop()}">Pobierz audio</a></div>`;
    }).catch(() => { $('#audio-slot').textContent = 'Nie udało się wczytać nagrania.'; });
    if (slides) blobUrl(slides).then((url) => {
      $('#slides-slot').outerHTML = `<iframe class="pdf-frame" src="${url}" title="Prezentacja"></iframe><div class="figure-actions"><a class="primary small" href="${url}" target="_blank" rel="noopener">Otwórz prezentację</a><a class="ghost small" href="${url}" download="lekcja-${pad(l.n)}-prezentacja.pdf">Pobierz PDF</a></div>`;
    }).catch(() => { $('#slides-slot').textContent = 'Nie udało się wczytać prezentacji.'; });
  }

  // ---------- fiszki ----------
  function mountFlashcards(el, cards, key) {
    let order = cards.map((_, i) => i);
    let pos = 0;
    const known = new Set(store.get('fc:' + key, []));
    store.set('fct:' + key, cards.length);
    el.innerHTML = `
      <div class="fc-wrap">
        <div class="fc-controls"><button class="ghost small" data-act="shuffle">Przetasuj</button><button class="ghost small" data-act="unknown">Tylko nieopanowane</button><button class="ghost small" data-act="all">Wszystkie</button></div>
        <div class="fc-stage"><button class="fc" aria-live="polite"><div class="fc-face fc-front"></div><div class="fc-face fc-back"></div></button></div>
        <div class="fc-controls">
          <button class="ghost" data-act="prev" aria-label="Poprzednia">←</button>
          <span class="fc-count"></span>
          <button class="ghost" data-act="next" aria-label="Następna">→</button>
        </div>
        <div class="fc-controls"><button class="ghost dunno" data-act="dunno">Nie wiem</button><button class="ghost know" data-act="know">Wiem</button></div>
        <div class="fc-hint">Kliknij kartę lub naciśnij spację, aby odwrócić. Strzałki przełączają karty.</div>
      </div>`;
    const card = $('.fc', el);
    const draw = () => {
      if (!order.length) order = cards.map((_, i) => i);
      const c = cards[order[pos]];
      card.classList.remove('flipped');
      $('.fc-front', el).innerHTML = `<span class="fc-label">Pytanie</span><div>${esc(c.front)}</div>`;
      $('.fc-back', el).innerHTML = `<span class="fc-label">Odpowiedź</span><div>${esc(c.back)}</div>`;
      $('.fc-count', el).textContent = `${pos + 1} / ${order.length} · opanowane ${known.size}/${cards.length}`;
    };
    const go = (d) => { pos = (pos + d + order.length) % order.length; draw(); };
    card.onclick = () => card.classList.toggle('flipped');
    el.addEventListener('click', (ev) => {
      const act = ev.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'prev') go(-1);
      if (act === 'next') go(1);
      if (act === 'shuffle') { order.sort(() => Math.random() - 0.5); pos = 0; draw(); }
      if (act === 'unknown') { order = cards.map((_, i) => i).filter((i) => !known.has(i)); pos = 0; draw(); }
      if (act === 'all') { order = cards.map((_, i) => i); pos = 0; draw(); }
      if (act === 'know' || act === 'dunno') {
        const i = order[pos];
        act === 'know' ? known.add(i) : known.delete(i);
        store.set('fc:' + key, [...known]);
        go(1);
      }
    });
    el.tabIndex = 0;
    el.addEventListener('keydown', (ev) => {
      if (ev.key === ' ') { ev.preventDefault(); card.classList.toggle('flipped'); }
      if (ev.key === 'ArrowRight') go(1);
      if (ev.key === 'ArrowLeft') go(-1);
    });
    draw();
  }

  // ---------- test ----------
  function mountQuiz(el, quiz, sid, n) {
    // answers[qi] = null (niesprawdzone) albo tablica zaznaczonych indeksów po sprawdzeniu
    let answers, picks;
    const reset = () => { answers = new Array(quiz.length).fill(null); picks = quiz.map(() => new Set()); };
    const nCorrect = (q) => q.answerOptions.filter((o) => o.isCorrect).length;
    const render = () => {
      el.innerHTML = `<p class="quiz-note"><strong>Uwaga:</strong> pytania są wielokrotnego wyboru – poprawnych odpowiedzi może być jedna lub kilka. Zaznacz wybrane odpowiedzi i kliknij „Sprawdź”.</p>` + quiz.map((q, qi) => `
        <div class="q" data-q="${qi}">
          <p class="q-text"><span class="qn">${qi + 1}.</span>${esc(q.question)}</p>
          <p class="q-meta">${nCorrect(q) > 1 ? `Zaznacz wszystkie poprawne odpowiedzi (${nCorrect(q)})` : 'Zaznacz poprawną odpowiedź'}</p>
          <div class="opts">${q.answerOptions.map((o, oi) => `<button class="opt" data-o="${oi}" aria-pressed="false">${esc(o.text)}</button>`).join('')}</div>
          <div class="q-actions"><button class="small" data-check disabled>Sprawdź</button>
          ${q.hint ? `<button class="ghost small hint-btn" data-hint>Podpowiedź</button>` : ''}</div>
          ${q.hint ? `<div class="hint" hidden>${esc(q.hint)}</div>` : ''}
        </div>`).join('') + `<div class="score" hidden></div><div class="figure-actions"><button class="ghost small" data-reset>Zacznij od nowa</button></div>`;
    };
    const isOk = (qi) => quiz[qi].answerOptions.every((o, i) => !!o.isCorrect === answers[qi].includes(i));
    const finish = () => {
      const score = quiz.filter((_, i) => isOk(i)).length;
      const box = $('.score', el);
      box.hidden = false;
      box.innerHTML = `<strong>${score} / ${quiz.length}</strong><span>${score / quiz.length >= 0.8 ? 'Świetnie, temat opanowany.' : score / quiz.length >= 0.5 ? 'Nieźle. Wróć do raportu przy błędnych odpowiedziach.' : 'Warto jeszcze raz przeczytać raport i przejrzeć fiszki.'}</span>`;
      const prev = lessonProgress(sid, n);
      if (!prev || score >= prev.score) store.set(`done:${sid}:${n}`, { score, total: quiz.length, at: Date.now() });
    };
    reset();
    render();
    el.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-reset]')) { reset(); render(); return; }
      const qEl = ev.target.closest('.q');
      if (!qEl) return;
      const qi = +qEl.dataset.q;
      if (ev.target.closest('[data-hint]')) { $('.hint', qEl).hidden = !$('.hint', qEl).hidden; return; }
      if (answers[qi] !== null) return;
      const btn = ev.target.closest('.opt');
      if (btn) {
        const oi = +btn.dataset.o;
        if (picks[qi].has(oi)) picks[qi].delete(oi); else picks[qi].add(oi);
        btn.classList.toggle('picked', picks[qi].has(oi));
        btn.setAttribute('aria-pressed', picks[qi].has(oi));
        $('[data-check]', qEl).disabled = picks[qi].size === 0;
        return;
      }
      if (ev.target.closest('[data-check]')) {
        answers[qi] = [...picks[qi]];
        qEl.querySelectorAll('.opt').forEach((b, i) => {
          const o = quiz[qi].answerOptions[i];
          const chosen = picks[qi].has(i);
          b.disabled = true;
          if (o.isCorrect) b.classList.add('correct');
          if (chosen && !o.isCorrect) b.classList.add('wrong');
          if (o.rationale && (chosen || o.isCorrect)) b.insertAdjacentHTML('beforeend', `<span class="why">${esc(o.rationale)}</span>`);
        });
        $('[data-check]', qEl).hidden = true;
        if (answers.every((a) => a !== null)) finish();
      }
    });
  }

  // ---------- panel administratora: lista kont z dostępem ----------
  async function renderAdmin() {
    crumbs([{ label: 'Konta i dostęp' }]);
    document.title = 'Konta · Portal KPG';
    view.innerHTML = `
      <section class="hero"><div class="eyebrow">Panel administratora</div><h1>Konta z dostępem</h1>
      <p>Dodaj adres Gmail, a ta osoba po zalogowaniu się kontem Google zobaczy wszystkie materiały. Administrator może też zarządzać kontami.</p></section>
      <section class="block">
        <form class="admin-form" id="add-user">
          <input type="email" id="new-email" placeholder="adres@gmail.com" required>
          <select id="new-role"><option value="user">Użytkownik</option><option value="admin">Administrator</option></select>
          <button class="primary" type="submit">Dodaj konto</button>
        </form>
        <p class="error" id="admin-error"></p>
        <table class="users"><thead><tr><th>Konto</th><th>Rola</th><th></th></tr></thead><tbody id="users"><tr><td colspan="3" class="loading">Wczytuję…</td></tr></tbody></table>
        <p class="note">Nie możesz usunąć ani zdegradować własnego konta, żeby portal nie został bez administratora.</p>
      </section>`;
    const me = emailOf(state.user);
    const load = async () => {
      const snap = await getDocs(collection(db, 'users'));
      const rows = snap.docs.map((d) => ({ email: d.id, ...d.data() })).sort((a, b) => a.email.localeCompare(b.email));
      $('#users').innerHTML = rows.map((r) => `
        <tr data-email="${esc(r.email)}">
          <td class="email">${esc(r.email)}${r.email === me ? ' <span class="tag">Ty</span>' : ''}</td>
          <td>${r.email === me ? 'Administrator' : `<select data-role><option value="user"${r.role !== 'admin' ? ' selected' : ''}>Użytkownik</option><option value="admin"${r.role === 'admin' ? ' selected' : ''}>Administrator</option></select>`}</td>
          <td>${r.email === me ? '' : '<button class="ghost small" data-del>Usuń</button>'}</td>
        </tr>`).join('');
    };
    const fail = (e) => { $('#admin-error').textContent = 'Nie udało się zapisać zmiany. Sprawdź adres i spróbuj ponownie.'; console.error(e); };
    $('#add-user').onsubmit = async (ev) => {
      ev.preventDefault();
      $('#admin-error').textContent = '';
      const email = $('#new-email').value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('#admin-error').textContent = 'To nie wygląda na adres e-mail.'; return; }
      try {
        await setDoc(doc(db, 'users', email), { role: $('#new-role').value, addedBy: me, addedAt: serverTimestamp() });
        $('#new-email').value = '';
        await load();
      } catch (e) { fail(e); }
    };
    $('#users').addEventListener('change', async (ev) => {
      const sel = ev.target.closest('[data-role]'); if (!sel) return;
      const email = sel.closest('tr').dataset.email;
      try { await setDoc(doc(db, 'users', email), { role: sel.value }, { merge: true }); } catch (e) { fail(e); }
    });
    $('#users').addEventListener('click', async (ev) => {
      if (!ev.target.closest('[data-del]')) return;
      const email = ev.target.closest('tr').dataset.email;
      try { await deleteDoc(doc(db, 'users', email)); await load(); } catch (e) { fail(e); }
    });
    try { await load(); } catch (e) { $('#users').innerHTML = '<tr><td colspan="3" class="error">Nie udało się wczytać listy kont.</td></tr>'; }
  }
}
