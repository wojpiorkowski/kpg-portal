"""Proste generatory diagramów SVG do raportów (motyw jasny/ciemny przez zmienne CSS portalu).

Specyfikacje (dict) używane w pliku Lxx_figures.json:
  {"type": "tree",  "title": "...", "left": {"head": "...", "items": ["..."]}, "right": {...}, "caption": "..."}
  {"type": "cards", "title": "...", "cols": 2, "items": [{"head": "...", "items": ["..."]}], "caption": "..."}
  {"type": "flow",  "title": "...", "steps": [{"head": "...", "sub": "..."}], "caption": "..."}
  {"type": "compare", "title": "...", "left": {...}, "right": {...}, "rows": [["kryterium","lewa","prawa"], ...]}
"""
import html
import textwrap

W = 720          # szerokość viewBox
FS = 15          # rozmiar czcionki
LH = 21          # interlinia
CH = 7.6         # średnia szerokość znaku


def esc(s):
    return html.escape(str(s), quote=True)


def wrap(text, width_px):
    n = max(8, int(width_px / CH))
    return textwrap.wrap(str(text), n) or [""]


def text_block(lines, x, y, cls="t", anchor="start"):
    out = []
    for i, ln in enumerate(lines):
        out.append(f'<text class="{cls}" x="{x}" y="{y + i * LH}" text-anchor="{anchor}">{esc(ln)}</text>')
    return "".join(out)


def banner(title, y=0):
    lines = wrap(title, W - 60)
    h = 18 + len(lines) * LH
    svg = f'<rect class="f-top" x="0" y="{y}" width="{W}" height="{h}" rx="10"/>'
    svg += text_block(lines, W / 2, y + 12 + FS, "t-top", "middle")
    return svg, h


def card(x, y, w, head, items, min_h=0):
    hl = wrap(head, w - 28)
    body = []
    for it in items:
        ls = wrap(it, w - 44)
        body.append(ls)
    h = 16 + len(hl) * LH + 8 + sum(len(b) * LH + 4 for b in body) + 6
    h = max(h, min_h)
    svg = f'<rect class="f-card" x="{x}" y="{y}" width="{w}" height="{h}" rx="10"/>'
    svg += f'<rect class="f-accent" x="{x}" y="{y}" width="5" height="{h}" rx="2"/>'
    yy = y + 10 + FS
    svg += text_block(hl, x + 16, yy, "t-head")
    yy += len(hl) * LH + 4
    for b in body:
        svg += f'<circle class="f-dot" cx="{x + 20}" cy="{yy - 5}" r="2.6"/>'
        svg += text_block(b, x + 30, yy, "t")
        yy += len(b) * LH + 4
    return svg, h


def arrow_down(x, y1, y2):
    return (f'<line class="f-line" x1="{x}" y1="{y1}" x2="{x}" y2="{y2 - 6}"/>'
            f'<path class="f-arrow" d="M{x - 6} {y2 - 10} L{x} {y2} L{x + 6} {y2 - 10} Z"/>')


def wrap_svg(inner, h, title, caption):
    cap = f'<figcaption>{esc(caption)}</figcaption>' if caption else ""
    return (f'<figure class="fig"><svg viewBox="0 0 {W} {h}" role="img" aria-label="{esc(title)}" '
            f'xmlns="http://www.w3.org/2000/svg">{inner}</svg>{cap}</figure>')


def tree(spec):
    ban, bh = banner(spec["title"])
    gap = 16
    w = (W - gap) / 2
    l, lh = card(0, bh + 44, w, spec["left"]["head"], spec["left"]["items"])
    r, rh = card(w + gap, bh + 44, w, spec["right"]["head"], spec["right"]["items"])
    h = max(lh, rh)
    # wyrównaj wysokości
    l, _ = card(0, bh + 44, w, spec["left"]["head"], spec["left"]["items"], h)
    r, _ = card(w + gap, bh + 44, w, spec["right"]["head"], spec["right"]["items"], h)
    cx1, cx2, top, mid = w / 2, w + gap + w / 2, bh, bh + 22
    conn = (f'<line class="f-line" x1="{W/2}" y1="{top}" x2="{W/2}" y2="{mid}"/>'
            f'<line class="f-line" x1="{cx1}" y1="{mid}" x2="{cx2}" y2="{mid}"/>'
            + arrow_down(cx1, mid, bh + 44) + arrow_down(cx2, mid, bh + 44))
    return wrap_svg(ban + conn + l + r, bh + 44 + h + 4, spec["title"], spec.get("caption"))


def cards(spec):
    ban, bh = banner(spec["title"])
    cols = spec.get("cols", 2)
    gap = 16
    w = (W - gap * (cols - 1)) / cols
    items = spec["items"]
    y = bh + 18
    inner = ban
    for i in range(0, len(items), cols):
        row = items[i:i + cols]
        hs = [card(0, 0, w, it["head"], it["items"])[1] for it in row]
        h = max(hs)
        for j, it in enumerate(row):
            s, _ = card(j * (w + gap), y, w, it["head"], it["items"], h)
            inner += s
        y += h + gap
    return wrap_svg(inner, y - gap + 4, spec["title"], spec.get("caption"))


def flow(spec):
    ban, bh = banner(spec["title"])
    steps = spec["steps"]
    w = W - 80
    y = bh + 18
    inner = ban
    for i, st in enumerate(steps):
        s, h = card(40, y, w, f'{i + 1}. {st["head"]}', [st["sub"]] if st.get("sub") else [])
        inner += s
        y += h
        if i < len(steps) - 1:
            inner += arrow_down(W / 2, y, y + 22)
            y += 22
    return wrap_svg(inner, y + 4, spec["title"], spec.get("caption"))


def compare(spec):
    ban, bh = banner(spec["title"])
    c0, c1 = 170, (W - 170) / 2
    y = bh + 14
    inner = ban
    heads = ["", spec["left"], spec["right"]]
    xs = [0, c0, c0 + c1]
    ws = [c0, c1, c1]
    # nagłówki kolumn
    hh = 0
    for k in (1, 2):
        ls = wrap(heads[k], ws[k] - 20)
        hh = max(hh, len(ls) * LH + 14)
    for k in (1, 2):
        inner += f'<rect class="f-accent2" x="{xs[k]}" y="{y}" width="{ws[k] - 4}" height="{hh}" rx="8"/>'
        inner += text_block(wrap(heads[k], ws[k] - 20), xs[k] + (ws[k] - 4) / 2, y + 10 + FS, "t-top", "middle")
    y += hh + 6
    for ri, row in enumerate(spec["rows"]):
        cells = [wrap(row[k], ws[k] - 20) for k in range(3)]
        rh = max(len(c) for c in cells) * LH + 14
        cls = "f-row" if ri % 2 == 0 else "f-row2"
        inner += f'<rect class="{cls}" x="0" y="{y}" width="{W}" height="{rh}" rx="6"/>'
        for k in range(3):
            inner += text_block(cells[k], xs[k] + 10, y + 7 + FS, "t-head" if k == 0 else "t")
        y += rh + 3
    return wrap_svg(inner, y + 2, spec["title"], spec.get("caption"))


BUILDERS = {"tree": tree, "cards": cards, "flow": flow, "compare": compare}


def render(spec):
    return BUILDERS[spec["type"]](spec)
