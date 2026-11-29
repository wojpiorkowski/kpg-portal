"""Wczytuje plan zajęć z arkusza (blok „KPG I”) i terminy zaliczeń, zapisuje `schedule` w catalog.json.
Użycie: python3 tools/make_schedule.py <folder_treści>   (plan-zajec.xlsx + schedule_deadlines.json w folderze treści)"""
import datetime
import json
import sys
from pathlib import Path

import openpyxl

SUBJ = {  # skróty/nazwy z arkusza -> id przedmiotu w catalog.json
    "PDG": "prawo-dzialalnosci-gospodarczej", "OZP": "organizacja-zadan-publicznych",
    "PSA": "procedury-sadowe-i-administracyjne", "UOG": "umowy",
    "Prawo działalności gospodarczej": "prawo-dzialalnosci-gospodarczej",
    "Organizacja zadań publicznych": "organizacja-zadan-publicznych",
    "Procedury sądowe i administracyjne": "procedury-sadowe-i-administracyjne",
    "Umowy w obrocie gospodarczym": "umowy",
    "Współczesne nurty w zarządzaniu i ekonomii": "wspolczesne-nurty",
    "Wykładnia i stosowanie prawa": "wykladnia",
    "Prawo karno-gospodarcze": "prawo-karno-gospodarcze",
    "Ochrona konkurencji": "ochrona-konkurencji",
}
EXTRA = {"ochrona-konkurencji": "Ochrona konkurencji"}
SHORT = {"prawo-dzialalnosci-gospodarczej": "PDG", "organizacja-zadan-publicznych": "OZP", "procedury-sadowe-i-administracyjne": "PSA",
         "umowy": "UOG", "wspolczesne-nurty": "Nurty zarz.", "wykladnia": "Wykładnia", "prawo-karno-gospodarcze": "Karno-gosp.", "ochrona-konkurencji": "Ochr. konk."}


def main(folder):
    folder = Path(folder)
    wb = openpyxl.load_workbook(folder / "plan-zajec.xlsx")
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    merged = {m.min_row for m in ws.merged_cells.ranges if m.min_col == 2 and m.max_col == 3}
    events, date = [], None
    for i, r in enumerate(rows):
        a = r[0]
        if isinstance(a, datetime.datetime):
            date = a.date().isoformat()
            continue
        if not (isinstance(a, str) and a[:1].isdigit() and "-" in a and ":" in a):
            continue
        s, e = [x.strip().zfill(5) for x in a.split("-")]
        nxt = rows[i + 1]
        b, c, rb, rc = r[1], r[2], nxt[1], nxt[2]
        if not (b or c):
            continue
        if (i + 1) in merged:  # wiersz wspólny dla obu grup
            name = b.split("–")[0].strip()
            events.append([date, s, e, SUBJ[name], "w", rb, 0, ""])
            continue
        for g, val, room in ((1, b, rb), (2, c, rc)):
            if not val:
                continue
            if "WYKŁAD" in val:  # przedmiot do wyboru: kolumna 1 = prawo karno-gosp., 2 = ochrona konkurencji
                name = val.split("–")[0].strip()
                name = name.split(" - ")[0].strip()
                events.append([date, s, e, SUBJ[name], "w", room, 0, "pkg" if g == 1 else "ok"])
            else:  # ćwiczenia w grupach
                events.append([date, s, e, SUBJ[val.strip()], "c", room, g, ""])
    # uwaga o przeniesionych zajęciach PDG (gr. 2, 05.12) – z arkusza warunków zaliczeń
    for ev in events:
        if ev[0] == "2026-12-05" and ev[3] == "prawo-dzialalnosci-gospodarczej" and ev[6] == 2:
            ev.append("Wg arkusza warunków zaliczeń zajęcia z 05.12 przeniesiono na 09.01 (gr. 2) – do potwierdzenia")
    deadlines = json.loads((folder / "schedule_deadlines.json").read_text(encoding="utf-8"))
    cp = folder / "catalog.json"
    cat = json.loads(cp.read_text(encoding="utf-8"))
    for s in cat["subjects"]:
        s["short"] = SHORT.get(s["id"], s["name"])
    EXTRA_SHORT = {k: v for k, v in SHORT.items() if k in EXTRA}
    cat["schedule"] = {"events": events, "deadlines": deadlines, "extra": EXTRA, "extra_short": EXTRA_SHORT,
                       "note": "Plan: KPG I. Ćwiczenia w grupach 1 i 2; wykłady wspólne. Przedmiot do wyboru: Prawo karno-gospodarcze lub Ochrona konkurencji."}
    cp.write_text(json.dumps(cat, ensure_ascii=False, indent=1), encoding="utf-8")
    print(len(events), "zajęć,", len(deadlines), "terminów zaliczeń")


if __name__ == "__main__":
    main(sys.argv[1])
