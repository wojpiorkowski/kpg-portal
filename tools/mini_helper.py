"""Pomocnik do pisania mini-quizów: q(pytanie, poprawna, [błędne x3], uzasadnienie)."""
import json, sys


def q(question, ok, wrong, why):
    opts = [{"text": ok, "isCorrect": True, "rationale": why}] + [{"text": w, "isCorrect": False, "rationale": ""} for w in wrong]
    return {"question": question, "answerOptions": opts}


def save(path, data):
    json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
