// Interaktywny przewodnik po portalu: dymki wskazujące elementy strony, „Dalej” / „Wstecz” / „Pomiń”.
// Kroki mogą przełączać podstrony (route) i czekać, aż element się pojawi.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const visible = (el) => !!el && el.getClientRects().length > 0;

async function waitFor(sel, ms = 9000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const el = document.querySelector(sel);
    if (visible(el)) return el;
    await wait(120);
  }
  return null;
}

export function runTour({ steps, onEnd }) {
  if (document.getElementById('tour-layer')) return;
  const layer = document.createElement('div');
  layer.id = 'tour-layer';
  layer.className = 'tour-layer';
  layer.innerHTML = '<div class="tour-spot"></div><div class="tour-tip" role="dialog" aria-live="polite"><div class="tour-arrow"></div><div class="tour-body"></div></div>';
  document.body.appendChild(layer);
  const spot = layer.querySelector('.tour-spot');
  const tip = layer.querySelector('.tour-tip');
  const body = layer.querySelector('.tour-body');
  const arrow = layer.querySelector('.tour-arrow');
  let i = -1, target = null, busy = false, closed = false, dir = 1;

  function place() {
    if (closed) return;
    const vw = window.innerWidth, vh = window.innerHeight, pad = 10;
    tip.style.maxWidth = Math.min(360, vw - 24) + 'px';
    if (!target) {
      spot.style.cssText = 'left:50%;top:50%;width:0;height:0;box-shadow:0 0 0 100vmax rgba(10,18,40,.6)';
      tip.style.left = Math.max(12, (vw - tip.offsetWidth) / 2) + 'px';
      tip.style.top = Math.max(12, (vh - tip.offsetHeight) / 2) + 'px';
      arrow.style.display = 'none';
      return;
    }
    const r = target.getBoundingClientRect();
    const x0 = Math.max(6, r.left - pad), y0 = Math.max(6, r.top - pad);
    const x1 = Math.min(vw - 6, r.right + pad), y1 = Math.min(vh - 6, r.bottom + pad);
    spot.style.cssText = `left:${x0}px;top:${y0}px;width:${Math.max(0, x1 - x0)}px;height:${Math.max(0, y1 - y0)}px`;
    const tw = tip.offsetWidth, th = tip.offsetHeight, gap = 16;
    const below = vh - y1, above = y0, right = vw - x1, left = x0;
    let side, tx, ty;
    if (below >= th + gap + 8) side = 'bottom';
    else if (above >= th + gap + 8) side = 'top';
    else if (right >= tw + gap + 8) side = 'right';
    else if (left >= tw + gap + 8) side = 'left';
    else side = 'inside';
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (side === 'bottom') { tx = cx - tw / 2; ty = y1 + gap; }
    else if (side === 'top') { tx = cx - tw / 2; ty = y0 - gap - th; }
    else if (side === 'right') { tx = x1 + gap; ty = cy - th / 2; }
    else if (side === 'left') { tx = x0 - gap - tw; ty = cy - th / 2; }
    else { tx = cx - tw / 2; ty = vh - th - 14; }
    tx = Math.min(Math.max(12, tx), vw - tw - 12);
    ty = Math.min(Math.max(12, ty), vh - th - 12);
    tip.style.left = tx + 'px';
    tip.style.top = ty + 'px';
    if (side === 'inside') { arrow.style.display = 'none'; return; }
    arrow.style.display = 'block';
    arrow.className = 'tour-arrow ' + side;
    if (side === 'bottom' || side === 'top') arrow.style.cssText = `left:${Math.min(Math.max(18, cx - tx), tw - 18)}px;top:auto;`;
    else arrow.style.cssText = `top:${Math.min(Math.max(18, cy - ty), th - 18)}px;left:auto;`;
  }

  function end(finished) {
    if (closed) return;
    closed = true;
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    document.removeEventListener('keydown', onKey, true);
    layer.remove();
    onEnd && onEnd(finished);
  }

  async function show(n, d) {
    if (busy || closed) return;
    busy = true;
    dir = d;
    while (n >= 0 && n < steps.length) {
      const s = steps[n];
      if (s.route && location.hash !== s.route) {
        tip.classList.add('loading');
        location.hash = s.route;
        await wait(250);
      }
      let el = null;
      if (s.sel) {
        el = await waitFor(s.sel, s.optional ? 1500 : 9000);
        if (!el) { n += d; continue; }
      }
      i = n; target = el;
      if (s.onShow) s.onShow(el);
      if (el) {
        const r = el.getBoundingClientRect();
        const tall = r.height > window.innerHeight * 0.7;
        el.scrollIntoView({ block: tall ? 'start' : 'center', behavior: 'instant' });
        if (tall) window.scrollBy(0, -80);
        await wait(80);
      }
      tip.classList.remove('loading');
      body.innerHTML = `<div class="tour-count">${n + 1} / ${steps.length}</div><h3>${s.title}</h3><p>${s.text}</p>
        <div class="tour-btns"><button type="button" class="ghost small" data-t="skip">Pomiń</button><span class="sp"></span>${n > 0 ? '<button type="button" class="ghost small" data-t="back">Wstecz</button>' : ''}<button type="button" class="primary small" data-t="next">${n === steps.length - 1 ? 'Zakończ' : (n === 0 ? 'Zaczynamy' : 'Dalej')}</button></div>`;
      place();
      requestAnimationFrame(place);
      busy = false;
      tip.querySelector('[data-t="next"]').focus({ preventScroll: true });
      return;
    }
    busy = false;
    end(true);
  }

  const next = () => (i >= steps.length - 1 ? end(true) : show(i + 1, 1));
  const back = () => show(Math.max(0, i - 1), -1);
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); end(false); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
  };
  layer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    if (b.dataset.t === 'skip') end(false);
    else if (b.dataset.t === 'back') back();
    else next();
  });
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  document.addEventListener('keydown', onKey, true);
  show(0, 1);
}
