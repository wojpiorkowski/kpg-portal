// Kalendarz zajęć: plan z arkusza + terminy zaliczeń, filtrowany grupą i przedmiotem do wyboru.
const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
const DOW = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'];
const DOW_LONG = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const fmtDay = (s) => { const d = parse(s); return `${DOW_LONG[d.getDay()]}, ${d.getDate()} ${GEN[d.getMonth()]}`; };


// Numeracja zajęć: które to z kolei zajęcia danego przedmiotu i formy (wykład/ćwiczenia) w całym semestrze, osobno dla grupy.
function seqMap(schedule, group) {
  const list = schedule.events.filter((e) => !e[6] || e[6] === group).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  const tot = {}, cur = {}, map = new Map();
  list.forEach((e) => { const k = e[3] + '|' + e[4]; tot[k] = (tot[k] || 0) + 1; });
  list.forEach((e) => { const k = e[3] + '|' + e[4]; cur[k] = (cur[k] || 0) + 1; map.set(e, `${cur[k]}/${tot[k]}`); });
  return map;
}

export function mountCalendar(root, { schedule, subjects, prefs, savePrefs }) {
  const subj = Object.fromEntries(subjects.map((s) => [s.id, s]));
  const shortOf = (id) => subj[id]?.short || schedule.extra_short?.[id] || nameOf(id);
  const nameOf = (id) => subj[id]?.name || schedule.extra?.[id] || id;
  const ids = [...new Set([...subjects.map((s) => s.id), ...Object.keys(schedule.extra || {})])];
  const hue = (id) => Math.round((ids.indexOf(id) * 47 + 215) % 360);
  const todayIso = iso(new Date());
  const state = { group: prefs.group || null, month: null };

  const mine = () => {
    const seq = seqMap(schedule, state.group);
    const ev = schedule.events.filter((e) => (!e[6] || e[6] === state.group))
      .map((e) => ({ n: seq.get(e), d: e[0], s: e[1], e: e[2], sub: e[3], type: e[4], room: e[5], note: e[8] || '' }));
    const dl = schedule.deadlines.filter((x) => (!x.grp || x.grp === state.group));
    return { ev, dl };
  };
  const months = () => [...new Set([...schedule.events.map((e) => e[0].slice(0, 7)), ...schedule.deadlines.map((x) => x.d.slice(0, 7))])].sort();
  const monthList = months();
  const pick = () => monthList.find((m) => m >= todayIso.slice(0, 7)) || monthList[monthList.length - 1];
  state.month = pick();

  const link = (id, label) => (subj[id] ? `<a href="#/${id}">${esc(label ?? nameOf(id))}</a>` : esc(label ?? nameOf(id)));
  const chipStyle = (id) => `style="--h:${hue(id)}"`;

  function draw() {
    const { ev, dl } = mine();
    const byDay = {};
    ev.forEach((e) => (byDay[e.d] ||= { ev: [], dl: [] }).ev.push(e));
    dl.forEach((x) => (byDay[x.d] ||= { ev: [], dl: [] }).dl.push(x));
    Object.values(byDay).forEach((v) => v.ev.sort((a, b) => a.s.localeCompare(b.s)));

    const [y, m] = state.month.split('-').map(Number);
    const first = new Date(y, m - 1, 1);
    const lead = (first.getDay() + 6) % 7;
    const dim = new Date(y, m, 0).getDate();
    let cells = '';
    for (let i = 0; i < Math.ceil((lead + dim) / 7) * 7; i++) {
      const dn = i - lead + 1;
      if (dn < 1 || dn > dim) { cells += '<div class="cal-cell off"></div>'; continue; }
      const key = `${y}-${pad(m)}-${pad(dn)}`;
      const day = byDay[key];
      const chips = day ? day.ev.map((e) => `<a class="cal-chip" ${chipStyle(e.sub)} href="#cal-${key}" title="${esc(nameOf(e.sub))}"><b>${e.s}</b> ${esc(shortOf(e.sub))}${e.type === 'c' ? ' <i>ćw.</i>' : ''} <i>${e.n}</i></a>`).join('')
        + day.dl.map((x) => `<a class="cal-chip dl" ${chipStyle(x.sub)} href="#cal-${key}">★ ${esc(nameOf(x.sub))}</a>`).join('') : '';
      cells += `<div class="cal-cell${day ? ' has' : ''}${key === todayIso ? ' today' : ''}"><span class="cal-dn">${dn}</span>${chips}</div>`;
    }

    // agenda miesiąca
    const days = Object.keys(byDay).filter((k) => k.startsWith(state.month)).sort();
    const agenda = days.length ? days.map((k) => {
      const v = byDay[k];
      const rows = v.ev.map((e) => `<li class="ag-row" ${chipStyle(e.sub)}><span class="ag-time">${e.s}–${e.e}</span><span class="ag-main">${link(e.sub)} <span class="tag">${e.type === 'c' ? 'ćwiczenia' : 'wykład'}</span> <span class="tag nr" title="Które to zajęcia z kolei">${e.n}</span>${e.note ? `<small class="ag-note">${esc(e.note)}</small>` : ''}</span><span class="ag-room">${esc(e.room || '')}</span></li>`).join('')
        + v.dl.map((x) => `<li class="ag-row dl" ${chipStyle(x.sub)}><span class="ag-time">${x.t ? x.t : '★'}</span><span class="ag-main"><b>Zaliczenie:</b> ${link(x.sub)} <span class="tag">${esc(x.kind)}</span> – ${esc(x.label)}${x.note ? `<small class="ag-note">${esc(x.note)}</small>` : ''}</span><span class="ag-room"></span></li>`).join('');
      return `<section class="ag-day${k === todayIso ? ' today' : ''}" id="cal-${k}"><h3>${esc(fmtDay(k))}</h3><ul>${rows}</ul></section>`;
    }).join('') : '<p class="muted">Brak zajęć w tym miesiącu dla wybranych ustawień.</p>';

    // terminy zaliczeń (wszystkie)
    const dls = [...dl].sort((a, b) => (a.d + (a.t || '')).localeCompare(b.d + (b.t || '')));
    const dlHtml = dls.map((x) => {
      const d = parse(x.d);
      return `<li class="dl-item${x.d < todayIso ? ' past' : ''}" ${chipStyle(x.sub)}><span class="dl-date">${d.getDate()}.${pad(d.getMonth() + 1)}${x.t ? `<small>${x.t}</small>` : ''}</span><div><strong>${link(x.sub)}</strong> <span class="tag">${esc(x.kind)}</span><div>${esc(x.label)}</div>${x.note ? `<small class="muted">${esc(x.note)}</small>` : ''}</div></li>`;
    }).join('');

    const idx = monthList.indexOf(state.month);
    const seg = (name, val, label) => `<button class="seg${state[name] === val ? ' on' : ''}" data-${name}="${val}">${label}</button>`;
    root.innerHTML = `
      <section class="hero"><div class="eyebrow">Plan zajęć · KPG I semestr</div><h1>Kalendarz</h1>
        <p>Plan zjazdów z terminami zaliczeń. Wybierz swoją grupę ćwiczeniową, a kalendarz dopasuje się do Ciebie. Wybór zapisuje się na Twoim koncie.</p></section>
      <div class="cal-controls">
        <div><span class="cal-lab">Moja grupa</span><span class="segs">${seg('group', 1, 'Grupa 1')}${seg('group', 2, 'Grupa 2')}</span></div>
        <button class="primary small" id="cal-ics"${state.group ? '' : ' disabled'}>Pobierz .ics</button>
      </div>
      ${state.group ? '' : '<p class="cal-hint">Wybierz grupę – do tego czasu widać tylko zajęcia wspólne (wykłady).</p>'}
      <div class="cal-nav"><button class="ghost small" id="cal-prev"${idx <= 0 ? ' disabled' : ''}>‹</button><h2>${MONTHS[m - 1]} ${y}</h2><button class="ghost small" id="cal-next"${idx >= monthList.length - 1 ? ' disabled' : ''}>›</button></div>
      <div class="cal-grid"><div class="cal-dow">${DOW.map((d) => `<span>${d}</span>`).join('')}</div><div class="cal-days">${cells}</div></div>
      <div class="cal-legend">${ids.filter((id) => ev.some((e) => e.sub === id)).map((id) => `<span class="cal-chip" ${chipStyle(id)}>${esc(nameOf(id))}</span>`).join('')}<span class="cal-chip dl">★ zaliczenie</span></div>
      <section class="block"><h2 class="block-title"><span class="icon">▦</span>Plan miesiąca</h2>${agenda}</section>
      <section class="block"><h2 class="block-title"><span class="icon">★</span>Terminy zaliczeń</h2><ul class="dl-list">${dlHtml}</ul>
        <p class="muted">Pozostałe zaliczenia odbywają się w sesji egzaminacyjnej lub zostaną ustalone przez prowadzących.</p></section>`;

    root.querySelectorAll('[data-group]').forEach((b) => b.addEventListener('click', () => {
      state.group = Number(b.dataset.group);
      savePrefs({ group: state.group });
      draw();
    }));
    root.querySelector('#cal-prev').onclick = () => { state.month = monthList[idx - 1]; draw(); };
    root.querySelector('#cal-next').onclick = () => { state.month = monthList[idx + 1]; draw(); };
    root.querySelector('#cal-ics').onclick = () => download(ev, dl);
    root.querySelectorAll('.cal-chip[href^="#cal-"]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      const t = root.querySelector(a.getAttribute('href'));
      if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1400); }
    }));
  }

  function download(ev, dl) {
    const esc2 = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
    const fold = (l) => { const o = []; while (l.length > 74) { o.push(l.slice(0, 74)); l = ' ' + l.slice(74); } o.push(l); return o.join('\r\n'); };
    const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
    const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Portal KPG//PL', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Studia KPG – grupa ' + state.group, 'X-WR-TIMEZONE:Europe/Warsaw',
      'BEGIN:VTIMEZONE', 'TZID:Europe/Warsaw', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
      'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE'];
    const t = (d, h) => d.replace(/-/g, '') + 'T' + h.replace(':', '') + '00';
    ev.forEach((e, i) => out.push('BEGIN:VEVENT', `UID:kpg-${e.d}-${e.s}-${e.sub}-${i}@portal-kpg`, `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Europe/Warsaw:${t(e.d, e.s)}`, `DTEND;TZID=Europe/Warsaw:${t(e.d, e.e)}`,
      `SUMMARY:${esc2(nameOf(e.sub) + (e.type === 'c' ? ' (ćwiczenia)' : ' (wykład)'))}`, `LOCATION:${esc2(e.room || '')}`, ...(e.note ? [`DESCRIPTION:${esc2(e.note)}`] : []), 'END:VEVENT'));
    dl.forEach((x, i) => {
      const nxt = (() => { const d = parse(x.d); d.setDate(d.getDate() + 1); return iso(d).replace(/-/g, ''); })();
      out.push('BEGIN:VEVENT', `UID:kpg-zal-${x.d}-${x.sub}-${i}@portal-kpg`, `DTSTAMP:${stamp}`,
        ...(x.t ? [`DTSTART;TZID=Europe/Warsaw:${t(x.d, x.t)}`, `DTEND;TZID=Europe/Warsaw:${t(x.d, x.t.replace(/^(\d+)/, (a) => pad(Number(a) + 1)))}`]
          : [`DTSTART;VALUE=DATE:${x.d.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${nxt}`]),
        `SUMMARY:${esc2('Zaliczenie: ' + nameOf(x.sub) + ' (' + x.kind + ')')}`, `DESCRIPTION:${esc2(x.label + (x.note ? ' – ' + x.note : ''))}`, 'END:VEVENT');
    });
    out.push('END:VCALENDAR');
    const url = URL.createObjectURL(new Blob([out.map(fold).join('\r\n')], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `kpg-plan-grupa-${state.group}.ics`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  draw();
}

// Prosty widok na stronie głównej: najbliższe zjazdy i zaliczenia + przełącznik grupy.
export function mountUpcoming(root, { schedule, subjects, prefs, savePrefs }) {
  const subj = Object.fromEntries(subjects.map((s) => [s.id, s]));
  const nameOf = (id) => subj[id]?.name || schedule.extra?.[id] || id;
  const ids = [...new Set([...subjects.map((s) => s.id), ...Object.keys(schedule.extra || {})])];
  const hue = (id) => Math.round((ids.indexOf(id) * 47 + 215) % 360);
  const today = iso(new Date());
  const shortOf = (id) => subj[id]?.short || schedule.extra_short?.[id] || nameOf(id);
  const state = { group: prefs.group || null, view: prefs.view === 'grid' ? 'grid' : 'list', month: null };
  const monthList = [...new Set([...schedule.events.map((e) => e[0].slice(0, 7)), ...schedule.deadlines.map((x) => x.d.slice(0, 7))])].sort();
  state.month = monthList.find((m) => m >= today.slice(0, 7)) || monthList[monthList.length - 1];
  const link = (id) => (subj[id] ? `<a href="#/${id}">${esc(nameOf(id))}</a>` : esc(nameOf(id)));

  function gridHtml() {
    const seq = seqMap(schedule, state.group);
    const byDay = {};
    schedule.events.filter((e) => !e[6] || e[6] === state.group).forEach((e) => (byDay[e[0]] ||= { ev: [], dl: [] }).ev.push(e));
    schedule.deadlines.filter((x) => !x.grp || x.grp === state.group).forEach((x) => (byDay[x.d] ||= { ev: [], dl: [] }).dl.push(x));
    const [y, m] = state.month.split('-').map(Number);
    const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const dim = new Date(y, m, 0).getDate();
    let cells = '';
    for (let i = 0; i < Math.ceil((lead + dim) / 7) * 7; i++) {
      const dn = i - lead + 1;
      if (dn < 1 || dn > dim) { cells += '<div class="cal-cell off"></div>'; continue; }
      const key = `${y}-${pad(m)}-${pad(dn)}`;
      const day = byDay[key];
      const chips = day ? day.ev.sort((a, b) => a[1].localeCompare(b[1])).map((e) => `<span class="cal-chip" style="--h:${hue(e[3])}" title="${esc(nameOf(e[3]))} ${e[1]}–${e[2]} ${esc(e[5] || '')}"><b>${e[1]}</b> ${esc(shortOf(e[3]))}${e[4] === 'c' ? ' <i>ćw.</i>' : ''} <i>${seq.get(e)}</i></span>`).join('')
        + day.dl.map((x) => `<span class="cal-chip dl" title="${esc(x.label)}">★ ${esc(shortOf(x.sub))}</span>`).join('') : '';
      cells += `<div class="cal-cell${day ? ' has' : ''}${key === today ? ' today' : ''}"><span class="cal-dn">${dn}</span>${chips}</div>`;
    }
    const idx = monthList.indexOf(state.month);
    return `<div class="cal-nav"><button class="ghost small" data-mv="-1"${idx <= 0 ? ' disabled' : ''}>‹</button><h3>${MONTHS[m - 1]} ${y}</h3><button class="ghost small" data-mv="1"${idx >= monthList.length - 1 ? ' disabled' : ''}>›</button></div>
      <div class="cal-grid"><div class="cal-dow">${DOW.map((d) => `<span>${d}</span>`).join('')}</div><div class="cal-days">${cells}</div></div>`;
  }

  function draw() {
    const seq = seqMap(schedule, state.group);
    const ev = schedule.events.filter((e) => e[0] >= today && (!e[6] || e[6] === state.group));
    const days = [...new Set(ev.map((e) => e[0]))].sort();
    const dl = schedule.deadlines.filter((x) => x.d >= today && (!x.grp || x.grp === state.group))
      .sort((a, b) => (a.d + (a.t || '')).localeCompare(b.d + (b.t || '')));
    const seg = (name, val, label) => `<button class="seg${state[name] === val ? ' on' : ''}" data-${name}="${val}">${label}</button>`;
    const dayHtml = days.map((k) => {
      const rows = ev.filter((e) => e[0] === k).sort((a, b) => a[1].localeCompare(b[1])).map((e) => `<li class="ag-row" style="--h:${hue(e[3])}"><span class="ag-time">${e[1]}–${e[2]}</span><span class="ag-main">${link(e[3])} <span class="tag">${e[4] === 'c' ? 'ćwiczenia' : 'wykład'}</span> <span class="tag nr" title="Które to zajęcia z kolei">${seq.get(e)}</span></span><span class="ag-room">${esc(e[5] || '')}</span></li>`).join('');
      return `<section class="ag-day${k === today ? ' today' : ''}"><h3>${esc(fmtDay(k))}</h3><ul>${rows}</ul></section>`;
    }).join('') || '<p class="muted">Brak nadchodzących zajęć.</p>';
    const dlHtml = dl.map((x) => { const d = parse(x.d); return `<li class="dl-item"><span class="dl-date">${d.getDate()}.${pad(d.getMonth() + 1)}${x.t ? `<small>${x.t}</small>` : ''}</span><div><strong>${link(x.sub)}</strong> <span class="tag">${esc(x.kind)}</span><div>${esc(x.label)}</div></div></li>`; }).join('') || '<p class="muted">Brak nadchodzących terminów zaliczeń.</p>';
    root.innerHTML = `
      <div class="cal-controls cal-controls-home">
        <div><span class="cal-lab">Moja grupa</span><span class="segs segs-big">${seg('group', 1, 'Grupa 1')}${seg('group', 2, 'Grupa 2')}</span></div>
        <span class="segs view-toggle"><button class="seg${state.view === 'list' ? ' on' : ''}" data-view="list">Lista</button><button class="seg${state.view === 'grid' ? ' on' : ''}" data-view="grid">Siatka</button></span>
      </div>
      ${state.group && state.view === 'grid' && !matchMedia('(max-width: 760px)').matches ? `<div class="home-grid">${gridHtml()}</div>` : state.group ? `<div class="home-cal"><div><h3 class="sub-title">Pozostałe zjazdy do końca semestru</h3>${dayHtml}</div><div><h3 class="sub-title">Zaliczenia</h3><ul class="dl-list">${dlHtml}</ul></div></div>` : '<p class="cal-hint">Wybierz grupę, aby zobaczyć swój plan.</p>'}`;
    root.querySelectorAll('[data-group]').forEach((b) => b.addEventListener('click', () => {
      state.group = Number(b.dataset.group);
      savePrefs({ group: state.group, view: state.view });
      draw();
    }));
    root.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
      state.view = b.dataset.view;
      savePrefs({ group: state.group, view: state.view });
      draw();
    }));
    root.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => {
      state.month = monthList[monthList.indexOf(state.month) + Number(b.dataset.mv)];
      draw();
    }));
  }
  draw();
}
