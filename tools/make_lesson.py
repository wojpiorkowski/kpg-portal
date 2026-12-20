#!/usr/bin/env python3
"""Składa lekcję w folderze z treścią (poza repo) z surowych plików z NotebookLM.

Użycie:
    python3 tools/make_lesson.py <folder_z_treścią> <id_przedmiotu> <numer_lekcji> <folder_z_surowymi_plikami>

Surowe pliki (nazwy ustala konwencja pobierania, prefiks to Lxx):
    Lxx_raport.md            raport (Markdown) skopiowany z NotebookLM
    Lxx_test.json            {"quiz":[...]} z NotebookLM (answerOptions, rationale, hint)
    Lxx_komiks.png           komiks (na końcu raportu, przed testem)
    Lxx_fiszki.json          [{"front","back"}, ...]
    Lxx_audio.m4a            albo Lxx_audio.part1, Lxx_audio.part2, ... (sklejane po kolei)
    Lxx_infografika.png      pobrana infografika
    Lxx_figures.json         opcjonalnie: grafiki SVG do raportu (patrz tools/figs.py)

Wynik: <folder_z_treścią>/<id>/lekcja-NN/{lesson.json, audio.m4a, infographic.jpg}
oraz ustawienie ready=true tej lekcji w catalog.json.
"""
import json
import re
import sys
from pathlib import Path

import bleach
import markdown

sys.path.insert(0, str(Path(__file__).resolve().parent))
import figs as figs_mod

ALLOWED_TAGS = [
    "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "ul", "ol", "li", "strong", "em", "b", "i",
    "blockquote", "code", "pre", "table", "thead", "tbody", "tr", "th", "td", "sup", "sub", "a",
]
ALLOWED_ATTRS = {"a": ["href", "title"]}


def insert_figures(md_text: str, figs: list) -> str:
    """Zamienia bloki ```...``` (diagramy ASCII) i dokłada grafiki po wskazanych nagłówkach."""
    by_block = {f["replace_block"]: i for i, f in enumerate(figs) if "replace_block" in f}
    after = [(f["after_heading"], i) for i, f in enumerate(figs) if "after_heading" in f]
    out, in_fence, n = [], False, 0
    for line in md_text.split("\n"):
        if line.strip().startswith("```"):
            if not in_fence:
                n += 1
                in_fence = True
                if n in by_block:
                    out.append(f"\n@@FIG{by_block[n]}@@\n")
                    in_fence = "skip"
                    continue
            else:
                skip = in_fence == "skip"
                in_fence = False
                if skip:
                    continue
        if in_fence == "skip":
            continue
        out.append(line)
        if line.startswith("#"):
            for prefix, i in after:
                if line.lstrip("# ").startswith(prefix):
                    out.append(f"\n@@FIG{i}@@\n")
    return "\n".join(out)


CITE_RE = re.compile(r"\s*[\[(](?:[^\]\[()]{0,30}?)?(?:[Ss]lajd|[Ss]lajdy|[Ww]ykład\s*\d)[^\]\[()]{0,80}[\])]")


def strip_cites(x):
    """Usuwa odwołania do źródeł typu [Slajd 18, Slajd 32] z tekstu (także zagnieżdżone w JSON-ie)."""
    if isinstance(x, str):
        return re.sub(r"(?<=\S) +([.,;:])(?=\s|$)", r"\1", CITE_RE.sub("", x))
    if isinstance(x, list):
        return [strip_cites(i) for i in x]
    if isinstance(x, dict):
        return {k: strip_cites(v) for k, v in x.items()}
    return x


LIST_RE = re.compile(r"^\s*([*+-]|\d+[.)])\s+")


def fix_lists(md: str) -> str:
    """Listy muszą zaczynać się od pustej linii; numerowane punkty sklejone w akapit rozbij na osobne linie."""
    out, in_code = [], False
    for line in md.split("\n"):
        if line.lstrip().startswith("```"):
            in_code = not in_code
        if in_code or line.lstrip().startswith(("|", "#", "@@")):
            out.append(line)
            continue
        is_item = bool(LIST_RE.match(line))
        if not is_item and len(line) > 80 and re.search(r"[:)] 1\. \S", line) and re.search(r" 2\. \S", line):
            # akapit z wbudowaną numeracją "… : 1. A 2. B 3. C"
            head, rest = re.split(r"(?<=[:)]) (?=1\. )", line, maxsplit=1)
            parts = re.split(r"(?<=[.;:)\w*_\"”]) (?=\d{1,2}\. (?:\*\*|[A-ZĄĆĘŁŃÓŚŹŻ]))", rest)
            out += [head, ""] + [f"{i + 1}. " + re.sub(r"^\d{1,2}\.\s+", "", t) for i, t in enumerate(parts)]
            out.append("")
            continue
        if is_item and out and out[-1].strip() and not LIST_RE.match(out[-1]) and not out[-1].startswith(("    ", "\t")):
            out.append("")
        if not is_item and out and LIST_RE.match(out[-1]) and line.strip() and not line.startswith((" ", "\t")):
            out.append("")
        out.append(line)
    return "\n".join(out)


def pdf_title(content, sid, n):
    try:
        cat = json.loads((content / "catalog.json").read_text(encoding="utf-8"))
        subj = next(x for x in cat["subjects"] if x["id"] == sid)
        lesson = next(x for x in subj["lessons"] if x["n"] == n)
        return f"Prezentacja – lekcja {n}: {lesson['title']}"
    except Exception:
        return f"Prezentacja – lekcja {n}"


def write_pdf(src, dst, title):
    """Kopiuje PDF z czytelnym tytułem w metadanych (przeglądarka pokazuje go zamiast nazwy-UUID)."""
    try:
        from pypdf import PdfReader, PdfWriter
        w = PdfWriter(clone_from=PdfReader(str(src)))
        w.add_metadata({"/Title": title})
        with open(dst, "wb") as f:
            w.write(f)
    except Exception:
        dst.write_bytes(src.read_bytes())


def render_report(md_text: str, figs=None) -> str:
    md_text = fix_lists(strip_cites(md_text))
    # Pierwszy nagłówek H1 to tytuł lekcji, który strona pokazuje osobno.
    figs = figs or []
    md_text = re.sub(r"\A\s*#\s+.*\n", "", md_text, count=1)
    if figs:
        md_text = insert_figures(md_text, figs)
    html = markdown.markdown(md_text, extensions=["tables", "fenced_code", "sane_lists"])
    html = bleach.clean(html, tags=ALLOWED_TAGS, attributes=ALLOWED_ATTRS, protocols=["http", "https"], strip=True)
    for i, f in enumerate(figs):
        html = html.replace(f"<p>@@FIG{i}@@</p>", figs_mod.render(f))
    return html


def main():
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    content, sid, n, raw = Path(sys.argv[1]), sys.argv[2], int(sys.argv[3]), Path(sys.argv[4])
    p = f"L{n:02d}"
    out = content / sid / f"lekcja-{n:02d}"
    out.mkdir(parents=True, exist_ok=True)
    lesson = {}

    report = raw / f"{p}_raport.md"
    if report.exists():
        figf = raw / f"{p}_figures.json"
        figs = json.loads(figf.read_text(encoding="utf-8")) if figf.exists() else []
        lesson["report_html"] = render_report(report.read_text(encoding="utf-8"), figs)

    quiz = raw / f"{p}_test.json"
    if quiz.exists():
        lesson["quiz"] = strip_cites(json.loads(quiz.read_text(encoding="utf-8"))["quiz"])
        import random  # tasujemy kolejność odpowiedzi, by poprawne nie były zawsze na tej samej pozycji
        for q in lesson["quiz"]:
            random.shuffle(q["answerOptions"])

    mini = raw / f"{p}_mini.json"
    if mini.exists():
        lesson["mini"] = strip_cites(json.loads(mini.read_text(encoding="utf-8")))

    cards = raw / f"{p}_fiszki.json"
    if cards.exists():
        lesson["flashcards"] = strip_cites(json.loads(cards.read_text(encoding="utf-8")))

    parts = sorted(raw.glob(f"{p}_audio.part*"))  # do 9 części
    single = raw / f"{p}_audio.m4a"
    if parts:
        (out / "audio.m4a").write_bytes(b"".join(f.read_bytes() for f in parts))
        lesson["audio"] = "audio.m4a"
    elif single.exists():
        (out / "audio.m4a").write_bytes(single.read_bytes())
        lesson["audio"] = "audio.m4a"


    png = raw / f"{p}_infografika.png"
    if png.exists():
        from PIL import Image
        im = Image.open(png).convert("RGB")
        im.save(out / "infographic.jpg", "JPEG", quality=86, optimize=True)
        lesson["infographic"] = "infographic.jpg"

    comic = raw / f"{p}_komiks.png"
    if comic.exists():
        from PIL import Image
        im = Image.open(comic).convert("RGB")
        im.save(out / "comic.jpg", "JPEG", quality=88, optimize=True)
        lesson["comic"] = "comic.jpg"

    (out / "lesson.json").write_text(json.dumps(lesson, ensure_ascii=False), encoding="utf-8")

    cat_path = content / "catalog.json"
    cat = json.loads(cat_path.read_text(encoding="utf-8"))
    for s in cat["subjects"]:
        if s["id"] == sid:
            for l in s["lessons"]:
                if l["n"] == n:
                    l["ready"] = True
    cat_path.write_text(json.dumps(cat, ensure_ascii=False, indent=1), encoding="utf-8")
    print("lekcja", n, "->", sorted(lesson.keys()))


if __name__ == "__main__":
    main()
