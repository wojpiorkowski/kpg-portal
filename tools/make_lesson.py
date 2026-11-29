#!/usr/bin/env python3
"""Składa lekcję w folderze z treścią (poza repo) z surowych plików z NotebookLM.

Użycie:
    python3 tools/make_lesson.py <folder_z_treścią> <id_przedmiotu> <numer_lekcji> <folder_z_surowymi_plikami>

Surowe pliki (nazwy ustala konwencja pobierania, prefiks to Lxx):
    Lxx_raport.md            raport (Markdown) skopiowany z NotebookLM
    Lxx_test.json            {"quiz":[...]} z NotebookLM (answerOptions, rationale, hint)
    Lxx_fiszki.json          [{"front","back"}, ...]
    Lxx_audio.m4a            albo Lxx_audio.part1, Lxx_audio.part2, ... (sklejane po kolei)
    Lxx_prezentacja.pdf      pobrany PDF prezentacji
    Lxx_infografika.png      pobrana infografika

Wynik: <folder_z_treścią>/<id>/lekcja-NN/{lesson.json, audio.m4a, slides.pdf, infographic.jpg}
oraz ustawienie ready=true tej lekcji w catalog.json.
"""
import json
import re
import sys
from pathlib import Path

import bleach
import markdown

ALLOWED_TAGS = [
    "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "ul", "ol", "li", "strong", "em", "b", "i",
    "blockquote", "code", "pre", "table", "thead", "tbody", "tr", "th", "td", "sup", "sub", "a",
]
ALLOWED_ATTRS = {"a": ["href", "title"]}


def render_report(md_text: str) -> str:
    # Pierwszy nagłówek H1 to tytuł lekcji, który strona pokazuje osobno.
    md_text = re.sub(r"\A\s*#\s+.*\n", "", md_text, count=1)
    html = markdown.markdown(md_text, extensions=["tables", "fenced_code", "sane_lists"])
    return bleach.clean(html, tags=ALLOWED_TAGS, attributes=ALLOWED_ATTRS, protocols=["http", "https"], strip=True)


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
        lesson["report_html"] = render_report(report.read_text(encoding="utf-8"))

    quiz = raw / f"{p}_test.json"
    if quiz.exists():
        lesson["quiz"] = json.loads(quiz.read_text(encoding="utf-8"))["quiz"]

    cards = raw / f"{p}_fiszki.json"
    if cards.exists():
        lesson["flashcards"] = json.loads(cards.read_text(encoding="utf-8"))

    parts = sorted(raw.glob(f"{p}_audio.part*"))  # do 9 części
    single = raw / f"{p}_audio.m4a"
    if parts:
        (out / "audio.m4a").write_bytes(b"".join(f.read_bytes() for f in parts))
        lesson["audio"] = "audio.m4a"
    elif single.exists():
        (out / "audio.m4a").write_bytes(single.read_bytes())
        lesson["audio"] = "audio.m4a"

    pdf = raw / f"{p}_prezentacja.pdf"
    if pdf.exists():
        (out / "slides.pdf").write_bytes(pdf.read_bytes())
        lesson["slides"] = "slides.pdf"

    png = raw / f"{p}_infografika.png"
    if png.exists():
        from PIL import Image
        im = Image.open(png).convert("RGB")
        im.save(out / "infographic.jpg", "JPEG", quality=86, optimize=True)
        lesson["infographic"] = "infographic.jpg"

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
