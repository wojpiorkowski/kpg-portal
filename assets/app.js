// Portal KPG: logowanie Google (Firebase), odczyt zaszyfrowanych materiałów i widoki.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, OAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, deleteDoc, collection, getDocs, addDoc, query, orderBy, limit, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js?v=8786161d';
import { mountNotes } from './notes.js?v=8786161d';
import { mountCalendar, mountUpcoming } from './calendar.js?v=8786161d';
import { runTour } from './tour.js?v=8786161d';
import { mountExam, mountCheatsheet } from './exam.js?v=8786161d';

{
  const $ = (sel, el = document) => el.querySelector(sel);
  const view = $('#view');
  const FREE_SUBJECTS = ['umowy', 'prawo-karno-gospodarcze'];
  const state = { unlocked: false, key: null, catalog: null, user: null, role: null, urls: new Map() };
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
    ['#logout', '#who', '#admin-link', '#cal-link', '#fb-fab'].forEach((s) => { $(s).hidden = true; });
    $('#unlock-msg').textContent = msg || 'Zaloguj się kontem Google, aby otworzyć materiały.';
    $('#unlock-error').textContent = isError ? isError : '';
    $('#login-btn').hidden = !!signedIn;
    $('#switch-btn').hidden = !signedIn;
  }

  async function login(kind) {
    $('#unlock-error').textContent = '';
    try {
      const provider = kind === 'microsoft' ? new OAuthProvider('microsoft.com') : new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (e?.code !== 'auth/popup-closed-by-user' && e?.code !== 'auth/cancelled-popup-request') {
        $('#unlock-error').textContent = e?.code === 'auth/operation-not-allowed' ? 'Logowanie kontem Microsoft nie jest jeszcze włączone.' : e?.code === 'auth/account-exists-with-different-credential' ? 'Ten adres ma już konto zalogowane inną metodą – użyj tamtej metody.' : 'Logowanie nie powiodło się. Spróbuj ponownie.';
      }
    }
  }
  $('#login-btn').onclick = () => login();
  $('#switch-btn').onclick = async () => { await signOut(auth); login(); };
  $('#logout').onclick = () => signOut(auth);

  onAuthStateChanged(auth, async (user) => {
    state.key = null; state.catalog = null; state.user = user; state.role = null; state.unlocked = false;
    state.urls.forEach((u) => URL.revokeObjectURL(u)); state.urls.clear();
    if (!user) return showLogin();
    $('#unlock').hidden = true;
    view.innerHTML = '<div class="loading">Sprawdzam dostęp…</div>';
    const email = emailOf(user);
    try {
      const me = await getDoc(doc(db, 'users', email));
      if (!me.exists()) throw new Error('no-access');
      state.role = me.data().role;
      state.unlocked = state.role === 'admin' ? me.data().unlocked !== false : me.data().unlocked === true;
      const secret = await getDoc(doc(db, 'secrets', 'content'));
      state.key = await KPG.importPrivate(secret.data().pkcs8);
      const buf = await fetchBin('catalog.bin');
      state.catalog = JSON.parse(new TextDecoder().decode(await KPG.decrypt(state.key, buf)));
    } catch (e) {
      return showLogin(`Konto ${email} nie ma dostępu do portalu. Poproś administratora o dodanie.`, '', true);
    }
    await loadCompleted();
    $('#who').textContent = email; $('#who').hidden = false;
    $('#logout').hidden = false;
    $('#admin-link').hidden = state.role !== 'admin';
    $('#cal-link').hidden = false;
    $('#fb-fab').hidden = false;
    route();
    if (state.role === 'admin') countNewFeedback();
    logLogin(email, user);
  });

  // ---------- aktywność: historia logowań i podsumowanie postępów (czyta tylko admin) ----------
  async function logLogin(email, user) {
    try {
      const tag = 'kpg:login:' + email;
      if (sessionStorage.getItem(tag)) { syncProgress(); return; } // jedno wpisanie na sesję karty
      await addDoc(collection(db, 'logins'), { email, name: user.displayName || '', at: serverTimestamp() });
      const ref = doc(db, 'activity', email);
      const cur = await getDoc(ref);
      await setDoc(ref, { email, name: user.displayName || '', lastLogin: serverTimestamp(), loginCount: (cur.exists() ? cur.data().loginCount || 0 : 0) + 1 }, { merge: true });
      sessionStorage.setItem(tag, '1'); // flaga dopiero po udanym zapisie, żeby nieudane próby były ponawiane
      syncProgress();
    } catch (e) { console.warn('Zapis logowania nie powiódł się', e); }
  }
  let syncTimer = null;
  function syncProgress() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(async () => {
      try {
        if (!state.catalog || !state.user) return;
        const progress = {};
        state.catalog.subjects.forEach((sc) => sc.lessons.filter((l) => l.ready).forEach((l) => {
          const st = lessonStats(sc.id, l.n);
          if (st.completed || st.activity > 0 || st.q) progress[`${sc.id}_${l.n}`] = { pct: st.pct, activity: st.activity, mp: st.mp, mt: st.mt, fc: st.fc, fct: st.fct, score: st.q ? st.q.score : null, total: st.q ? st.q.total : null };
        }));
        if (!Object.keys(progress).length) return;
        await setDoc(doc(db, 'activity', emailOf(state.user)), { email: emailOf(state.user), progress, progressAt: serverTimestamp() }, { merge: true });
      } catch (e) { /* offline */ }
    }, 1500);
  }

  // ---------- zgłaszanie uwag (dymek w rogu) ----------
  const FB_CATS = { termin: 'Termin', tresc: 'Treść', zaliczenie: 'Zaliczenie', inne: 'Inne' };
  $('#fb-fab').addEventListener('click', () => {
    if ($('#fb-modal')) return;
    const page = location.hash || '#/', pageTitle = document.title;
    const m = document.createElement('div');
    m.id = 'fb-modal'; m.className = 'fb-modal';
    m.innerHTML = `<form class="fb-card">
      <h3>Zgłoś uwagę</h3>
      <p class="muted">Strona: ${esc(pageTitle)}</p>
      <label>Kategoria<select name="category">${Object.entries(FB_CATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>Uwaga<textarea name="text" rows="5" maxlength="2000" required placeholder="Co jest nie tak lub co warto poprawić?"></textarea></label>
      <p class="error" id="fb-err"></p>
      <div class="fb-actions"><button type="button" class="ghost small" data-cancel>Anuluj</button><button type="submit" class="primary small">Wyślij</button></div>
    </form>`;
    document.body.appendChild(m);
    const close = () => m.remove();
    m.addEventListener('click', (e) => { if (e.target === m) close(); });
    $('[data-cancel]', m).onclick = close;
    $('textarea', m).focus();
    $('form', m).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, btn = $('button[type=submit]', f);
      btn.disabled = true;
      try {
        await addDoc(collection(db, 'feedback'), { email: emailOf(state.user), name: state.user.displayName || '', category: f.category.value, text: f.text.value.trim(), page, pageTitle, status: 'new', createdAt: serverTimestamp() });
        f.innerHTML = '<h3>Dziękuję!</h3><p>Uwaga została zapisana.</p><div class="fb-actions"><button type="button" class="primary small" data-cancel>Zamknij</button></div>';
        $('[data-cancel]', f).onclick = close;
        setTimeout(close, 2500);
      } catch (err) { console.error(err); $('#fb-err').textContent = 'Nie udało się wysłać uwagi. Spróbuj ponownie.'; btn.disabled = false; }
    };
  });
  async function countNewFeedback() {
    try {
      const snap = await getDocs(collection(db, 'feedback'));
      const n = snap.docs.filter((d) => d.data().status === 'new').length;
      $('#admin-link').textContent = n ? `Konta i uwagi (${n})` : 'Konta i uwagi';
    } catch (e) { /* brak reguł lub offline */ }
  }

  // ---------- pomocnicze ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const lessonDir = (sid, n) => `${sid}/lekcja-${pad(n)}`;
  function crumbs(parts) {
    $('#crumbs').innerHTML = parts.map((p) => (p.href ? `<a href="${p.href}">${esc(p.label)}</a>` : `<span>${esc(p.label)}</span>`)).join('<span class="sep">/</span>');
  }
  function lessonProgress(sid, n) { return store.get(`done:${sid}:${n}`, null); }
  // Ukończone lekcje: mapa {`${przedmiot}_${n}`: znacznik czasu}; kopia lokalna + Firestore notes/{email}/lessons/_completed (między urządzeniami)
  const completedMap = () => store.get('completed', {});
  // Brak wpisu = stary postęp: lekcja z podejściem do testu liczy się jako ukończona; wpis 0 = ręcznie cofnięte
  const isCompleted = (sid, n) => { const v = completedMap()[`${sid}_${n}`]; return v === undefined ? !!lessonProgress(sid, n) : !!v; };
  const completedRef = () => doc(db, 'notes', emailOf(state.user), 'lessons', '_completed');
  async function loadCompleted() {
    try {
      const d = await getDoc(completedRef());
      store.set('completed', d.exists() ? (d.data().map || {}) : {});
    } catch (e) { /* offline: zostaje kopia lokalna */ }
  }
  async function setCompleted(sid, n, on) {
    const m = { ...completedMap() };
    m[`${sid}_${n}`] = on ? Date.now() : 0;
    store.set('completed', m);
    syncProgress();
    try { await setDoc(completedRef(), { map: m, updatedAt: serverTimestamp() }); return true; } catch (e) { return false; }
  }
  // Wskaźniki w lekcji: raport (mini-quizy), fiszki, test – informacyjnie, bez wpływu na ukończenie
  function lessonStats(sid, n) {
    const mt = store.get(`minit:${sid}:${n}`, 0);
    const mp = Object.keys(store.get(`mini:${sid}:${n}`, {})).length;
    const read = mt ? mp >= mt : store.get(`read:${sid}:${n}`, false);
    const readFrac = mt ? Math.min(1, mp / mt) : (read ? 1 : 0);
    const fc = store.get(`fc:${sid}:${n}`, []).length;
    const fct = store.get(`fct:${sid}:${n}`, 0);
    const q = lessonProgress(sid, n);
    const parts = [readFrac, fct ? Math.min(1, fc / fct) : 0, q ? q.score / q.total : 0];
    const completed = isCompleted(sid, n);
    // Ukończenie lekcji = ręczne oznaczenie przez użytkownika (nie każdy korzysta z fiszek czy testu); reszta to tylko wskaźniki pomocnicze.
    return { read, mp, mt, fc, fct, q, completed, pct: completed ? 100 : 0, activity: Math.round((parts[0] + parts[1] + parts[2]) / 3 * 100) };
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
    if (parts[0] === 'kalendarz') return renderCalendar();
    if (parts[0] === 'admin') return state.role === 'admin' ? renderAdmin() : renderHome();
    const subject = state.catalog.subjects.find((s) => s.id === parts[0]);
    if (subject && !isOpen(subject)) return renderHome();
    if (!subject) return renderHome();
    if (parts.length === 1) return renderSubject(subject);
    if (parts[1] === 'egzamin' || parts[1] === 'sciaga') return renderStudyTool(subject, parts[1]);
    const lesson = subject.lessons.find((l) => String(l.n) === parts[1]);
    if (!lesson || !lesson.ready) return renderSubject(subject);
    return renderLesson(subject, lesson);
  }

  // ---------- moje podkreślenia (na stronie głównej: przedmiot → lekcja → fragmenty) ----------
  async function loadAllHighlights() {
    const box = $('#all-hl-list');
    if (!box) return;
    const me = emailOf(state.user);
    try {
      const snap = await getDocs(collection(db, 'notes', me, 'lessons'));
      const bySubj = new Map();
      snap.forEach((d) => {
        if (!d.id.endsWith('_hl')) return;
        const [sid, n] = d.id.split('_');
        const subj = state.catalog.subjects.find((x) => x.id === sid);
        if (!subj) return;
        const lesson = subj.lessons.find((l) => String(l.n) === n);
        (d.data().items || []).forEach((it) => { if (!bySubj.has(sid)) bySubj.set(sid, []); bySubj.get(sid).push({ sid, n, lesson, ...it }); });
      });
      if (!bySubj.size) { box.className = ''; box.innerHTML = '<p class="note-hint">Nie masz jeszcze podkreśleń. Zaznacz fragment raportu w lekcji i kliknij „Podkreśl”.</p>'; return; }
      box.className = 'notes-list';
      box.innerHTML = state.catalog.subjects.filter((s) => bySubj.has(s.id)).map((s) => {
        const rows = bySubj.get(s.id).sort((a, b) => (Number(a.n) - Number(b.n)) || ((a.start || 0) - (b.start || 0)));
        const lessons = [...new Set(rows.map((r) => r.n))];
        return `<details class="hl-subject"><summary>${esc(s.name)} <small>(${rows.length})</small></summary>` + lessons.map((n) => {
          const group = rows.filter((r) => r.n === n);
          const les = group[0].lesson;
          return `<details class="hl-lesson"><summary>Lekcja ${esc(n)}${les ? ': ' + esc(les.title) : ''} <small>(${group.length})</small></summary>` + group.map((r) => `<a class="note-item hl-item" href="#/${r.sid}/${r.n}" data-goto="${esc(r.id)}"><blockquote>${esc(r.quote)}</blockquote></a>`).join('') + '</details>';
        }).join('') + '</details>';
      }).join('');
      box.querySelectorAll('[data-goto]').forEach((a) => a.addEventListener('click', () => { try { sessionStorage.setItem('kpg:goto', a.dataset.goto); } catch (e) { /* nic */ } }));
    } catch (e) { box.className = ''; box.innerHTML = '<p class="note-hint">Nie udało się wczytać podkreśleń (brak połączenia lub uprawnień).</p>'; }
  }

  // ---------- kalendarz zajęć ----------
  async function renderCalendar() {
    crumbs([{ label: 'Kalendarz' }]);
    document.title = 'Kalendarz · Portal KPG';
    const sched = state.catalog.schedule;
    if (!sched) { view.innerHTML = '<section class="hero"><h1>Kalendarz</h1><p>Plan zajęć nie jest jeszcze dostępny.</p></section>'; return; }
    view.innerHTML = '<div class="loading">Wczytuję kalendarz…</div>';
    const { prefs, savePrefs } = await calPrefs();
    view.innerHTML = '';
    const subjects = state.catalog.subjects.map((s) => ({ id: s.id, name: s.name, short: s.short }));
    mountCalendar(view, {
      schedule: sched, subjects, prefs, savePrefs,
    });
  }
  async function calPrefs() {
    const ref = doc(db, 'notes', emailOf(state.user), 'lessons', '_prefs');
    let prefs = store.get('calprefs', {});
    try { const d = await getDoc(ref); if (d.exists()) { prefs = { ...prefs, ...(d.data().calendar || {}) }; store.set('calprefs', prefs); } } catch (e) { /* offline: lokalne ustawienia */ }
    return { prefs, savePrefs: async (p) => { prefs = { ...prefs, ...p }; store.set('calprefs', prefs); try { await setDoc(ref, { calendar: prefs, updatedAt: serverTimestamp() }, { merge: true }); } catch (e) { /* zostaje lokalnie */ } } };
  }
  async function mountHomeCalendar() {
    const box = $('#home-cal');
    const sched = state.catalog.schedule;
    if (!box || !sched) { if (box) box.closest('section').remove(); return; }
    const { prefs, savePrefs } = await calPrefs();
    if (!$('#home-cal')) return;
    mountUpcoming(box, { schedule: sched, subjects: state.catalog.subjects.map((s) => ({ id: s.id, name: s.name, short: s.short })), prefs, savePrefs });
  }

  const isOpen = (s) => state.unlocked || FREE_SUBJECTS.includes(s.id);

  // ---------- strona główna ----------
  function renderHome() {
    crumbs([]);
    document.title = 'Portal KPG';
    const hasReady = (s) => s.lessons.some((l) => l.ready);
    const ordered = state.catalog.subjects.slice().sort((a, b) => (isOpen(b) - isOpen(a)) || (hasReady(b) - hasReady(a)));
    const cardOf = (s) => {
      const ready = s.lessons.filter((l) => l.ready).length;
      const done = s.lessons.filter((l) => lessonStats(s.id, l.n).completed).length;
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
    };
    const openCards = ordered.filter(isOpen).map(cardOf).join('');
    const lockedCards = ordered.filter((s) => !isOpen(s)).map(cardOf).join('');
    view.innerHTML = `
      <section class="hero">
        <div class="eyebrow">Konsulting Prawny i Gospodarczy · semestr I</div>
        <h1>Twoje lekcje</h1>
        <p>Każdy przedmiot podzielony na tematy. W lekcji: raport do czytania, podsumowanie audio, infografika, fiszki i test na koniec. Wszystko z Twoich notesów NotebookLM.</p>
      </section>
      <div id="subjects-grid" class="${lockedCards ? 'has-lock' : ''}"><div class="grid">${openCards}</div>${lockedCards ? `<div class="lockwrap"><div class="grid">${lockedCards}</div><div class="lockmsg"><div>Bliknij na piwko, żeby odblokować 🍺<small>781 202 299 <button type="button" class="ghost small" id="copy-blik">Kopiuj</button></small></div></div></div>` : ''}</div>
      <div class="notes-pair">
        <section class="block" id="all-notes"><h2 class="block-title"><span class="icon">✎</span>Moje notatki</h2><div id="all-notes-list" class="loading">Wczytuję notatki…</div></section>
        <section class="block" id="all-hl"><details class="hl-main"><summary class="block-title"><span class="icon">🖍</span>Moje podkreślenia</summary><div id="all-hl-list" class="loading">Wczytuję podkreślenia…</div></details></section>
      </div>
      <section class="block"><h2 class="block-title"><span class="icon">▦</span>Plan i zaliczenia</h2><div id="home-cal" class="loading">Wczytuję plan…</div></section>`;
    $('.hero', view).insertAdjacentHTML('beforeend', '<button class="ghost small" id="tour-open" type="button">Jak korzystać z portalu</button>');
    $('#tour-open').onclick = () => startTour(false);
    const cb = $('#copy-blik');
    if (cb) cb.onclick = async () => {
      try { await navigator.clipboard.writeText('781202299'); cb.textContent = 'Skopiowano ✓'; } catch (e) { cb.textContent = '781202299'; }
      setTimeout(() => { cb.textContent = 'Kopiuj'; }, 2000);
    };
    initTour();
    loadAllNotes();
    loadAllHighlights();
    mountHomeCalendar();
  }

  // ---------- przewodnik „Jak korzystać z portalu” (przy pierwszym logowaniu) ----------
  function tourSteps() {
    let subj = state.catalog.subjects.find((x) => x.lessons.some((l) => l.ready));
    const les = subj && subj.lessons.find((l) => l.ready);
    const route = subj && les ? `#/${subj.id}/${les.n}` : null;
    const L = (o) => (route ? { route, ...o } : null);
    return [
      { title: 'Witaj w portalu KPG', text: 'Pokażę Ci w kilku krokach, jak się tu uczyć. Możesz przejść przewodnik przyciskiem „Dalej” albo w każdej chwili go pominąć.', route: '#/' },
      { route: '#/', sel: '#subjects-grid a.card', title: 'Przedmioty', text: 'Tu wybierasz przedmiot. Kafelki wyszarzone to przedmioty, do których lekcje dopiero powstają. Na kafelku widać postęp.', onShow: () => $('#subjects-grid')?.classList.add('tour-lift') },
      L({ sel: '.lesson-head', title: 'Lekcje', text: 'Każdy przedmiot dzieli się na lekcje (tematy). Pokażę Ci przykładową lekcję: przechodzisz ją od góry do dołu.' }),
      L({ sel: '#infografika', title: 'Infografika', text: 'Na początek jedna plansza z całym tematem. Możesz ją powiększyć i pobrać.' }),
      L({ sel: '#audio', optional: true, title: 'Podsumowanie audio', text: 'Nagranie do odsłuchania, np. w drodze. Jest przy lekcjach, do których już je przygotowano.' }),
      L({ sel: '#raport', title: 'Raport', text: 'Główna treść lekcji, czytana jak skrypt, z grafikami. Spis sekcji (po prawej na szerokim ekranie) pozwala skakać po lekcji.' }),
      L({ sel: '.mini-quiz', title: 'Mini-quizy', text: 'Pod sekcjami raportu są mini-quizy (po 2 pytania). Ich zaliczenie liczy się jako przeczytanie raportu. Rozwiń, aby odpowiedzieć.' }),
      L({ sel: '.report', title: 'Notatki', text: 'Zaznacz dowolny fragment raportu i kliknij „Dodaj notatkę” albo „Podkreśl”. Notatki zobaczysz na stronie głównej, a podkreślenia (zielone) w sekcji „Moje podkreślenia” obok notatek, pogrupowane według przedmiotów.' }),
      L({ sel: '#fiszki', title: 'Fiszki', text: 'Pytanie po jednej stronie, odpowiedź po drugiej. Klikaj kartę, aby ją odwrócić, i oznaczaj, co już umiesz („Wiem” / „Nie wiem”).' }),
      L({ sel: '#test', title: 'Test', text: 'Pytania jedno- i wielokrotnego wyboru z podpowiedziami i wyjaśnieniami. W pytaniach wielokrotnych zaznacz kilka odpowiedzi i kliknij „Sprawdź”. Fiszki i test są dla Ciebie – postęp przedmiotu liczy się z lekcji, które oznaczysz jako ukończone (przycisk na samym dole lekcji).' }),
      { route: '#/', sel: '#all-notes', title: 'Moje notatki', text: 'Wszystkie Twoje notatki z lekcji zbierają się tutaj. Kliknięcie przenosi do miejsca w raporcie.' },
      { route: '#/', sel: '#fb-fab', title: 'Zgłoś uwagę', text: 'Zauważyłeś błąd w treści lub terminie, albo masz pomysł? Ten przycisk jest na każdej stronie i trafia prosto do administratora.' },
      { route: '#/', title: 'To wszystko!', text: 'Do tego przewodnika wrócisz w każdej chwili przyciskiem „Jak korzystać z portalu” pod nagłówkiem strony głównej. Miłej nauki!' },
    ].filter(Boolean);
  }
  function startTour(lock) {
    const me = emailOf(state.user);
    if (lock) $('#subjects-grid')?.classList.add('locked');
    runTour({
      steps: tourSteps(),
      onEnd: async () => {
        $('#subjects-grid')?.classList.remove('locked', 'tour-lift');
        if (location.hash !== '#/' && location.hash !== '') location.hash = '#/';
        $('#subjects-grid')?.classList.remove('locked', 'tour-lift');
        store.set('tour:' + me, true);
        try { await setDoc(doc(db, 'notes', me, 'lessons', '_prefs'), { tourSeen: true }, { merge: true }); } catch (e) { /* zostaje lokalnie */ }
      },
    });
  }
  async function initTour() {
    const me = emailOf(state.user);
    if (store.get('tour:' + me, false)) return;
    try {
      const d = await getDoc(doc(db, 'notes', me, 'lessons', '_prefs'));
      if (d.exists() && d.data().tourSeen) { store.set('tour:' + me, true); return; }
    } catch (e) { /* offline: pokaż przewodnik */ }
    if (location.hash && location.hash !== '#/') return;
    startTour(true);
  }

  async function loadAllNotes() {
    const box = $('#all-notes-list');
    if (!box) return;
    const me = emailOf(state.user);
    try {
      const snap = await getDocs(collection(db, 'notes', me, 'lessons'));
      const rows = [];
      snap.forEach((d) => {
        if (d.id.endsWith('_progress') || d.id.endsWith('_hl') || d.id.startsWith('_')) return;
        const [sid, n] = d.id.split('_');
        const subj = state.catalog.subjects.find((x) => x.id === sid);
        const lesson = subj?.lessons.find((l) => String(l.n) === n);
        (d.data().items || []).forEach((it) => rows.push({ sid, n, subj, lesson, ...it }));
      });
      rows.sort((a, b) => (b.at || 0) - (a.at || 0));
      if (!rows.length) { box.className = ''; box.innerHTML = '<p class="note-hint">Nie masz jeszcze notatek. Zaznacz fragment raportu w lekcji, aby dodać pierwszą.</p>'; return; }
      box.className = 'notes-list';
      box.innerHTML = rows.map((r) => `<a class="note-item" href="#/${r.sid}/${r.n}" data-goto="${esc(r.id)}">
        <small>${esc(r.subj?.name || r.sid)} · Lekcja ${esc(r.n)}${r.lesson ? ': ' + esc(r.lesson.title) : ''}</small>
        <blockquote>${esc(r.quote.length > 200 ? r.quote.slice(0, 200) + '…' : r.quote)}</blockquote>${r.note ? `<p>${esc(r.note)}</p>` : ''}</a>`).join('');
      box.querySelectorAll('[data-goto]').forEach((a) => a.addEventListener('click', () => { try { sessionStorage.setItem('kpg:goto', a.dataset.goto); } catch (e) { /* nic */ } }));
    } catch (e) { box.className = ''; box.innerHTML = '<p class="note-hint">Nie udało się wczytać notatek (brak połączenia lub uprawnień).</p>'; }
  }

  // ---------- przedmiot ----------
  async function renderSubject(s) {
    crumbs([{ label: s.name }]);
    document.title = s.name + ' · Portal KPG';
    const items = s.lessons.map((l) => {
      const st = lessonStats(s.id, l.n);
      const done = st.completed;
      const chips = l.ready ? `<span class="tag ${st.read ? 'ok' : ''}">raport ${st.mt ? st.mp + '/' + st.mt : (st.read ? '✓' : '–')}</span><span class="tag ${st.fct && st.fc >= st.fct ? 'ok' : ''}">fiszki ${st.fct ? st.fc + '/' + st.fct : '–'}</span><span class="tag ${st.q ? 'ok' : ''}">test ${st.q ? st.q.score + '/' + st.q.total : '–'}</span>` : '';
      const inner = `<span class="num">${l.n}</span><div><h3>${esc(l.title)}${done ? '<span class="tag ok">ukończona ✓</span>' : ''}${l.ready ? '' : '<span class="tag">wkrótce</span>'}</h3><p>${esc(l.scope || '')}</p>${l.ready ? `<div class="chips">${chips}</div>` : ''}</div>`;
      return `<li class="lesson-item ${done ? 'done' : ''}">${l.ready ? `<a href="#/${s.id}/${l.n}">${inner}</a>` : `<div class="locked">${inner}</div>`}</li>`;
    }).join('');
    const credit = (s.credit && s.credit.length) ? `<section class="block credit"><h2 class="block-title"><span class="icon">✓</span>Warunki zaliczenia</h2><div class="credit-grid">${s.credit.map((c) => `<div class="credit-card"><h3>${esc(c.form)}<span class="tag">${esc(c.who)}</span></h3><p class="credit-how">${esc(c.how)}</p><p><strong>Termin:</strong> ${esc(c.when)}</p>${c.extra ? `<p class="credit-extra">${esc(c.extra)}</p>` : ''}${c.list && c.list.length ? `<ol class="credit-list">${c.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}</div>`).join('')}</div></section>` : '';
    view.innerHTML = `
      <section class="hero">
        <div class="eyebrow">Przedmiot</div>
        <h1>${esc(s.name)}</h1>
        ${s.info ? `<p>${esc(s.info)}</p>` : ''}
        <div class="subject-progress"><div class="progress"><span style="width:${subjectPct(s)}%"></span></div><span class="muted">Postęp w przedmiocie: ${subjectPct(s)}%</span></div>
      </section>
      ${s.lessons.some((l) => l.ready) ? `<div class="study-tools"><a class="study-tool" href="#/${s.id}/egzamin"><strong>Egzamin próbny</strong><span>Losowe pytania z całego przedmiotu, limit czasu i wynik na koniec</span></a><a class="study-tool" href="#/${s.id}/sciaga"><strong>Ściąga przed egzaminem</strong><span>Pojęcia, przepisy, terminy i pułapki z testów na kilku stronach</span></a></div>` : ''}
      ${credit}
      <ol class="lesson-list">${items}</ol>`;
  }

  async function renderStudyTool(s, kind) {
    const exam = kind === 'egzamin';
    crumbs([{ label: s.name, href: '#/' + s.id }, { label: exam ? 'Egzamin próbny' : 'Ściąga' }]);
    document.title = `${exam ? 'Egzamin próbny' : 'Ściąga'} · ${s.name} · Portal KPG`;
    view.innerHTML = `<section class="hero"><div class="eyebrow">${esc(s.name)}</div><h1>${exam ? 'Egzamin próbny' : 'Ściąga przed egzaminem'}</h1></section><div id="tool-slot"></div>`;
    const loadLesson = (l) => loadJSON(lessonDir(s.id, l.n) + '/lesson.json');
    try { await (exam ? mountExam : mountCheatsheet)($('#tool-slot'), { subject: s, loadLesson, store }); }
    catch (e) { console.warn(e); $('#tool-slot').innerHTML = '<p class="error">Nie udało się wczytać materiałów.</p>'; }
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
    const audio = f(data.audio), info = f(data.infographic), comic = f(data.comic);
    const sections = [
      info && ['infografika', 'Infografika'],
      audio && ['audio', 'Podsumowanie audio'],
      data.report_html && ['raport', 'Raport'],
      comic && ['komiks', 'Komiks'],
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
          ${comic ? `<section class="block" id="komiks"><h2 class="block-title"><span class="icon">☺</span>Komiks</h2><div class="figure" id="comic-slot"><div class="loading">Odszyfrowuję…</div></div></section>` : ''}
          ${data.flashcards?.length ? `<section class="block" id="fiszki"><h2 class="block-title"><span class="icon">⇄</span>Fiszki</h2><div id="fc-slot"></div></section>` : ''}
          ${data.quiz?.length ? `<section class="block" id="test"><h2 class="block-title"><span class="icon">✓</span>Test sprawdzający</h2><div id="quiz-slot"></div></section>` : ''}
          <section class="complete-box" id="complete-box"></section>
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

    const box = $('#complete-box');
    const drawComplete = () => {
      const done = isCompleted(s.id, l.n);
      box.className = 'complete-box' + (done ? ' is-done' : '');
      const label = done ? 'Lekcja ukończona ✓' : 'Oznacz lekcję jako ukończoną' + (next ? ' i przejdź do następnej' : '');
      box.innerHTML = `<button class="primary complete-btn" data-complete>${label}</button>`
        + (done ? `<button class="ghost small" data-uncomplete>Cofnij oznaczenie</button>${next ? `<a class="ghost small" href="#/${s.id}/${next.n}">Następna lekcja →</a>` : ''}` : '')
        + '<span class="complete-msg muted" role="status"></span>';
      const msg = $('.complete-msg', box);
      $('[data-complete]', box).onclick = async () => {
        if (done) { if (next) location.hash = `#/${s.id}/${next.n}`; return; }
        const ok = await setCompleted(s.id, l.n, true);
        if (next) { location.hash = `#/${s.id}/${next.n}`; return; }
        drawComplete();
        if (!ok) $('.complete-msg', box).textContent = 'Zapisano na tym urządzeniu; synchronizacja nie powiodła się.';
      };
      const un = $('[data-uncomplete]', box);
      if (un) un.onclick = async () => { await setCompleted(s.id, l.n, false); drawComplete(); };
    };
    drawComplete();

    const endEl = $('#read-end');
    if (endEl && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { store.set(`read:${s.id}:${l.n}`, true); io.disconnect(); } });
      io.observe(endEl);
    }
    const reportEl = $('.report');
    if (reportEl && data.mini) mountMini(reportEl, data.mini, s.id, l.n);
    if (reportEl) {
      const nid = `${s.id}_${l.n}`, me = emailOf(state.user);
      const ref = () => doc(db, 'notes', me, 'lessons', nid);
      let gotoId = null;
      try { gotoId = sessionStorage.getItem('kpg:goto'); sessionStorage.removeItem('kpg:goto'); } catch (e) { /* nic */ }
      const href = () => doc(db, 'notes', me, 'lessons', nid + '_hl');
      mountNotes(reportEl, {
        goto: gotoId,
        async loadHl() {
          try { const d = await getDoc(href()); if (d.exists()) { const items = d.data().items || []; store.set('hl:' + nid, items); return items; } return store.get('hl:' + nid, []); }
          catch (e) { return store.get('hl:' + nid, []); }
        },
        async saveHl(items) {
          store.set('hl:' + nid, items);
          await setDoc(href(), { items, updatedAt: serverTimestamp() });
        },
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
    if (comic) mountImage($('#comic-slot'), comic, 'Komiks: ' + l.title);
    if (info) mountImage($('#info-slot'), info, 'Infografika: ' + l.title);
    if (audio) blobUrl(audio).then((url) => {
      $('#audio-slot').outerHTML = `<audio controls preload="metadata" src="${url}"></audio><div class="figure-actions"><a class="ghost small" href="${url}" download="lekcja-${pad(l.n)}-audio.${audio.split('.').pop()}">Pobierz audio</a></div>`;
    }).catch(() => { $('#audio-slot').textContent = 'Nie udało się wczytać nagrania.'; });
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
        store.set('fc:' + key, [...known]); syncProgress();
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


  // ---------- mini-quizy po sekcjach raportu (postęp zapisywany w Firebase) ----------
  function mountMini(report, mini, sid, n) {
    const total = Object.keys(mini).length;
    store.set(`minit:${sid}:${n}`, total);
    const me = emailOf(state.user), pid = `${sid}_${n}_progress`;
    const passed = () => store.get(`mini:${sid}:${n}`, {});
    const saveRemote = async () => { try { await setDoc(doc(db, 'notes', me, 'lessons', pid), { mini: passed(), updatedAt: serverTimestamp() }); } catch (e) { /* offline: zostaje kopia lokalna */ } };
    const shuffle = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
    const isNum = (el) => /^H[1-6]$/.test(el.tagName) && /^\s*\d+\.\s/.test(el.textContent);
    const numOf = (el) => String(parseInt(el.textContent, 10));
    const boxes = {};
    let cur = null;
    const place = (key, before) => {
      if (!key || !mini[key] || boxes[key]) return;
      const box = document.createElement('details');
      box.className = 'mini-quiz'; box.dataset.sec = key;
      if (before) report.insertBefore(box, before); else report.appendChild(box);
      boxes[key] = box;
    };
    [...report.children].forEach((el) => { if (isNum(el)) { place(cur, el); cur = numOf(el); } });
    place(cur, null);

    const draw = (key) => {
      const box = boxes[key], done = !!passed()[key];
      const qs = mini[key].map((q) => ({ ...q, opts: shuffle(q.answerOptions) }));
      box.innerHTML = `<summary><h4><span class="mq-ico" aria-hidden="true">✎</span> Mini-quiz · sekcja ${esc(key)} <span class="mq-count">${qs.length} pytania</span> ${done ? '<span class="tag ok">zaliczone ✓</span>' : ''}</h4></summary><div class="mq-body">` + qs.map((q, qi) => `
        <div class="mq" data-qi="${qi}"><p>${esc(q.question)}</p>
        ${q.opts.map((o, oi) => `<button class="opt" data-oi="${oi}">${esc(o.text)}</button>`).join('')}</div>`).join('')
        + `<div class="mq-actions"><button class="primary small" data-check disabled>Sprawdź</button><span class="mq-result"></span></div></div>`;
      const sel = new Array(qs.length).fill(null);
      const chk = $('[data-check]', box), res = $('.mq-result', box);
      box.querySelectorAll('.mq').forEach((mq) => mq.addEventListener('click', (ev) => {
        const b = ev.target.closest('.opt');
        if (!b || b.disabled) return;
        mq.querySelectorAll('.opt').forEach((x) => x.classList.remove('picked'));
        b.classList.add('picked'); sel[+mq.dataset.qi] = +b.dataset.oi;
        chk.disabled = sel.some((v) => v === null);
      }));
      chk.addEventListener('click', () => {
        let ok = 0;
        qs.forEach((q, qi) => {
          const mq = box.querySelectorAll('.mq')[qi];
          mq.querySelectorAll('.opt').forEach((b, oi) => {
            const o = q.opts[oi]; b.disabled = true;
            if (o.isCorrect) b.classList.add('correct');
            else if (oi === sel[qi]) b.classList.add('wrong');
            if (o.isCorrect && o.rationale) b.insertAdjacentHTML('beforeend', `<span class="why">${esc(o.rationale)}</span>`);
          });
          if (q.opts[sel[qi]].isCorrect) ok++;
        });
        chk.hidden = true;
        if (ok === qs.length) {
          res.textContent = 'Zaliczone!';
          const p = passed(); p[key] = true; store.set(`mini:${sid}:${n}`, p); saveRemote(); syncProgress();
          box.querySelector('h4').insertAdjacentHTML('beforeend', ' <span class="tag ok">zaliczone ✓</span>');
        } else {
          res.innerHTML = `Poprawnie ${ok} z ${qs.length}. <button class="ghost small" data-retry>Spróbuj ponownie</button>`;
          $('[data-retry]', box).onclick = () => { draw(key); box.open = true; };
        }
      });
    };
    Object.keys(boxes).forEach(draw);
    // zsynchronizuj z Firebase (suma lokalnych i zdalnych zaliczeń)
    getDoc(doc(db, 'notes', me, 'lessons', pid)).then((d) => {
      const merged = { ...(d.exists() ? d.data().mini || {} : {}), ...passed() };
      store.set(`mini:${sid}:${n}`, merged);
      Object.keys(boxes).forEach((k) => { if (merged[k] && !$('.tag', $('h4', boxes[k]))) draw(k); });
      if (Object.keys(merged).length !== Object.keys(d.exists() ? d.data().mini || {} : {}).length) saveRemote();
    }).catch(() => {});
  }

  // ---------- test ----------
  function mountQuiz(el, quiz, sid, n) {
    // answers[qi] = null (niesprawdzone) albo tablica zaznaczonych indeksów po sprawdzeniu
    let answers, picks;
    // kolejność opcji jest mieszana przy każdym otwarciu i „Zacznij od nowa” (isCorrect/rationale zostają przy opcji)
    const shuf = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
    const reset = () => { quiz = quiz.map((q) => ({ ...q, answerOptions: shuf(q.answerOptions) })); answers = new Array(quiz.length).fill(null); picks = quiz.map(() => new Set()); };
    const nCorrect = (q) => q.answerOptions.filter((o) => o.isCorrect).length;
    const render = () => {
      el.innerHTML = `<p class="quiz-note"><strong>Uwaga:</strong> pytania są wielokrotnego wyboru – poprawnych odpowiedzi może być jedna lub kilka. Zaznacz wybrane odpowiedzi i kliknij „Sprawdź”.</p>` + quiz.map((q, qi) => `
        <div class="q" data-q="${qi}">
          <p class="q-text"><span class="qn">${qi + 1}.</span>${esc(q.question)}</p>
          <p class="q-meta">Zaznacz wszystkie poprawne odpowiedzi</p>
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
      if (!prev || score >= prev.score) { store.set(`done:${sid}:${n}`, { score, total: quiz.length, at: Date.now() }); syncProgress(); }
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
      <p>Dodaj adres (możesz wkleić wiele naraz), a ta osoba po zalogowaniu się kontem Google zobaczy wszystkie materiały. Administrator może też zarządzać kontami.</p></section>
      <section class="block">
        <form class="admin-form" id="add-user">
          <textarea id="new-email" rows="1" placeholder="adres@gmail.com (lub wiele adresów, po jednym w linii)" required></textarea>
          <select id="new-role"><option value="user">Użytkownik</option><option value="admin">Administrator</option></select>
          <button class="primary" type="submit">Dodaj konto</button>
        </form>
        <p class="error" id="admin-error"></p>
        <table class="users"><thead><tr><th>Konto</th><th>Rola</th><th>Pozostałe moduły</th><th></th></tr></thead><tbody id="users"><tr><td colspan="4" class="loading">Wczytuję…</td></tr></tbody></table>
        <p class="note">Nie możesz usunąć ani zdegradować własnego konta, żeby portal nie został bez administratora.</p>
      </section>
      <section class="block"><h2 class="block-title"><span class="icon">📊</span>Aktywność użytkowników</h2>
        <div id="act-summary" class="loading">Wczytuję…</div>
        <h3 class="act-sub">Ostatnie logowania</h3>
        <div id="act-logins"></div></section>
      <section class="block"><h2 class="block-title"><span class="icon">💬</span>Zgłoszone uwagi</h2>
        <div class="fb-filter"><button class="seg on" data-f="new">Nowe</button><button class="seg" data-f="all">Wszystkie</button></div>
        <div id="fb-list" class="loading">Wczytuję…</div></section>`;
    let fbFilter = 'new';
    const loadFb = async () => {
      const box = $('#fb-list');
      try {
        const snap = await getDocs(collection(db, 'feedback'));
        let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        const nNew = rows.filter((r) => r.status === 'new').length;
        $('#admin-link').textContent = nNew ? `Konta i uwagi (${nNew})` : 'Konta i uwagi';
        if (fbFilter === 'new') rows = rows.filter((r) => r.status === 'new');
        box.className = '';
        box.innerHTML = rows.map((r) => `<article class="fb-item ${r.status === 'done' ? 'done' : ''}" data-id="${esc(r.id)}">
          <header><span class="tag">${esc(FB_CATS[r.category] || r.category)}</span> <strong>${esc(r.name || r.email)}</strong> <small class="muted">${esc(r.email)} · ${r.createdAt ? new Date(r.createdAt.seconds * 1000).toLocaleString('pl-PL') : ''}</small></header>
          <p>${esc(r.text)}</p>
          <footer><a href="${esc(r.page || '#/')}">${esc(r.pageTitle || r.page || 'strona')}</a>
            <button class="ghost small" data-toggle>${r.status === 'done' ? 'Otwórz ponownie' : 'Oznacz jako załatwione'}</button>
            <button class="ghost small" data-delfb>Usuń</button></footer></article>`).join('') || '<p class="muted">Brak uwag.</p>';
      } catch (e) { box.textContent = 'Nie udało się wczytać uwag.'; console.error(e); }
    };
    $('#fb-list').addEventListener('click', async (ev) => {
      const art = ev.target.closest('.fb-item'); if (!art) return;
      const id = art.dataset.id;
      try {
        if (ev.target.closest('[data-toggle]')) {
          const done = !art.classList.contains('done');
          await updateDoc(doc(db, 'feedback', id), { status: done ? 'done' : 'new', resolvedAt: done ? serverTimestamp() : null });
        } else if (ev.target.closest('[data-delfb]')) {
          if (!confirm('Usunąć tę uwagę?')) return;
          await deleteDoc(doc(db, 'feedback', id));
        } else return;
        loadFb();
      } catch (e) { console.error(e); }
    });
    document.querySelectorAll('.fb-filter [data-f]').forEach((b) => b.addEventListener('click', () => {
      fbFilter = b.dataset.f;
      document.querySelectorAll('.fb-filter .seg').forEach((x) => x.classList.toggle('on', x === b));
      loadFb();
    }));
    loadFb();
    const loadActivity = async () => {
      const sumBox = $('#act-summary'), logBox = $('#act-logins');
      const fmt = (t) => (t?.seconds ? new Date(t.seconds * 1000).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : '–');
      try {
        const acts = (await getDocs(collection(db, 'activity'))).docs.map((d) => ({ email: d.id, ...d.data() }));
        const lessons = {};
        state.catalog.subjects.forEach((sc) => sc.lessons.filter((l) => l.ready).forEach((l) => { lessons[`${sc.id}_${l.n}`] = `${sc.short || sc.name} · L${l.n}`; }));
        const totalReady = Object.keys(lessons).length || 1;
        acts.sort((a, b) => (b.lastLogin?.seconds || 0) - (a.lastLogin?.seconds || 0));
        sumBox.className = '';
        sumBox.innerHTML = acts.length ? `<table class="users act"><thead><tr><th>Konto</th><th>Ostatnie logowanie</th><th>Logowań</th><th>Postęp (średnio z gotowych lekcji)</th><th>Szczegóły</th></tr></thead><tbody>` + acts.map((a) => {
          const pr = a.progress || {};
          const sum = Object.values(pr).reduce((x, p) => x + (p.pct || 0), 0);
          const pct = Math.round(sum / totalReady);
          const det = Object.entries(pr).sort().map(([k, p]) => `<li>${esc(lessons[k] || k)}: ${p.pct >= 100 ? 'ukończona' : 'w toku'} <small class="muted">(mini-quizy ${p.mp}/${p.mt || 0}, fiszki ${p.fc}/${p.fct || 0}, test ${p.score == null ? '–' : p.score + '/' + p.total})</small></li>`).join('');
          return `<tr><td class="email">${esc(a.name || '')} <small class="muted">${esc(a.email)}</small></td><td>${fmt(a.lastLogin)}</td><td>${a.loginCount || 0}</td>
            <td><div class="progress thin"><span style="width:${pct}%"></span></div><small>${pct}%</small></td>
            <td>${det ? `<details><summary>Lekcje (${Object.keys(pr).length})</summary><ul class="act-det">${det}</ul></details>` : '<span class="muted">brak</span>'}</td></tr>`;
        }).join('') + '</tbody></table>' : '<p class="muted">Brak danych. Pojawią się po kolejnych logowaniach użytkowników.</p>';
        const logs = (await getDocs(query(collection(db, 'logins'), orderBy('at', 'desc'), limit(100)))).docs.map((d) => d.data());
        logBox.innerHTML = logs.length ? `<table class="users"><thead><tr><th>Kiedy</th><th>Konto</th></tr></thead><tbody>${logs.map((l) => `<tr><td>${fmt(l.at)}</td><td class="email">${esc(l.name || '')} <small class="muted">${esc(l.email)}</small></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Brak zapisanych logowań.</p>';
      } catch (e) { sumBox.className = ''; sumBox.innerHTML = '<p class="error">Nie udało się wczytać aktywności (czy reguły Firestore są opublikowane?).</p>'; console.error(e); }
    };
    loadActivity();
    const me = emailOf(state.user);
    const load = async () => {
      const snap = await getDocs(collection(db, 'users'));
      const rows = snap.docs.map((d) => ({ email: d.id, ...d.data() })).sort((a, b) => a.email.localeCompare(b.email));
      $('#users').innerHTML = rows.map((r) => `
        <tr data-email="${esc(r.email)}">
          <td class="email">${esc(r.email)}${r.email === me ? ' <span class="tag">Ty</span>' : ''}</td>
          <td>${r.email === me ? 'Administrator' : `<select data-role><option value="user"${r.role !== 'admin' ? ' selected' : ''}>Użytkownik</option><option value="admin"${r.role === 'admin' ? ' selected' : ''}>Administrator</option></select>`}</td>
          <td><label class="mod-unlock"><input type="checkbox" data-unlock${(r.role === 'admin' ? r.unlocked !== false : r.unlocked) ? ' checked' : ''}> odblokowane</label></td>
          <td>${r.email === me ? '' : '<button class="ghost small" data-del>Usuń</button>'}</td>
        </tr>`).join('');
    };
    const fail = (e) => { $('#admin-error').textContent = 'Nie udało się zapisać zmiany. Sprawdź adres i spróbuj ponownie.'; console.error(e); };
    $('#add-user').onsubmit = async (ev) => {
      ev.preventDefault();
      $('#admin-error').textContent = '';
      const list = [...new Set(($('#new-email').value.toLowerCase().match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/g) || []))];
      if (!list.length) { $('#admin-error').textContent = 'To nie wygląda na adres e-mail.'; return; }
      try {
        for (const email of list) await setDoc(doc(db, 'users', email), { role: $('#new-role').value, unlocked: false, addedBy: me, addedAt: serverTimestamp() });
        $('#new-email').value = '';
        await load();
      } catch (e) { fail(e); }
    };
    $('#users').addEventListener('change', async (ev) => {
      const sel = ev.target.closest('[data-role]'); if (!sel) return;
      const email = sel.closest('tr').dataset.email;
      try { await setDoc(doc(db, 'users', email), { role: sel.value }, { merge: true }); } catch (e) { fail(e); }
    });
    $('#users').addEventListener('change', async (ev) => {
      const cb = ev.target.closest('[data-unlock]'); if (!cb) return;
      const email = cb.closest('tr').dataset.email;
      try { await setDoc(doc(db, 'users', email), { unlocked: cb.checked }, { merge: true }); if (email === me) state.unlocked = cb.checked; } catch (e) { cb.checked = !cb.checked; fail(e); }
    });
    $('#users').addEventListener('click', async (ev) => {
      if (!ev.target.closest('[data-del]')) return;
      const email = ev.target.closest('tr').dataset.email;
      try { await deleteDoc(doc(db, 'users', email)); await load(); } catch (e) { fail(e); }
    });
    try { await load(); } catch (e) { $('#users').innerHTML = '<tr><td colspan="3" class="error">Nie udało się wczytać listy kont.</td></tr>'; }
  }
}
