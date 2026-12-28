#!/usr/bin/env python3
"""Najde na úvodních stranách testů dva sloupce pokynů a zapíše jejich polohu.

Aplikace je podle src/data/cover-columns.json skládá pod sebe, aby byl na
displeji vždy jen jeden sloupec. Spustit znovu stačí po přidání nových testů:
    npm run tests:fetch && python3 scripts/cover-columns.py
Potřebuje poppler (pdftoppm) a numpy.
"""
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TESTS = ROOT / "public" / "tests"
OUT = ROOT / "src" / "data" / "cover-columns.json"
K = 2  # pixelů na bod PDF


def longest_run(line):
    edges = np.flatnonzero(np.diff(np.concatenate(([0], line.astype(np.int8), [0]))))
    return int((edges[1::2] - edges[::2]).max()) if len(edges) else 0


def analyse(pdf):
    raw = subprocess.run(
        ["pdftoppm", "-r", str(72 * K), "-gray", "-f", "1", "-l", "1", str(pdf)],
        capture_output=True, check=True,
    ).stdout
    magic, size, depth, data = raw.split(b"\n", 3)
    w, h = map(int, size.split())
    ink = np.frombuffer(data, np.uint8, w * h).reshape(h, w) < 235

    lo, hi = int(w * 0.45), int(w * 0.55)
    x = max(range(lo, hi), key=lambda c: ink[int(h * 0.3):int(h * 0.8), c].sum())
    if ink[int(h * 0.3):int(h * 0.8), x].mean() < 0.6:
        return None
    left = x
    while ink[int(h * 0.3):int(h * 0.8), left - 1].mean() > 0.5:
        left -= 1
    right = x
    while ink[int(h * 0.3):int(h * 0.8), right + 1].mean() > 0.5:
        right += 1

    rules = [y for y in range(h) if longest_run(ink[y]) > w * 0.6]
    above = [y for y in rules if y < h * 0.4]
    below = [y for y in rules if y > h * 0.7]
    if not above or not below:
        return None
    top, bottom = max(above) + 1, min(below)

    def box(x0, x1):
        part = ink[top:bottom, x0:x1]
        xs, ys = np.flatnonzero(part.any(0)), np.flatnonzero(part.any(1))
        return [x0 + xs[0] - 2, top + ys[0] - 2, x0 + xs[-1] + 3, top + ys[-1] + 3]

    a, b = box(0, left - 1), box(right + 2, w)
    a[2], b[0] = min(a[2], left - 1), max(b[0], right + 2)

    # Kontrola: mimo hlavičku, oba sloupce, patičku a dělicí čáru nesmí nic zbýt.
    rest = ink.copy()
    rest[:top] = rest[bottom:] = False
    rest[:, left - 1:right + 2] = False
    for x0, y0, x1, y1 in (a, b):
        rest[y0:y1, x0:x1] = False
    # Sloupec se nesmí dotýkat dělicí čáry, jinak by řez něco odsekl.
    touching = ink[top:bottom, left - 3:left - 1].sum() + ink[top:bottom, right + 2:right + 4].sum()
    if rest.any() or touching:
        print(f"POZOR {pdf.name}: zbytek {int(rest.sum())}, dotyk {int(touching)}", file=sys.stderr)
    pt = lambda box: [round(float(v) / K, 1) for v in box]
    return {"top": top / K, "bottom": bottom / K, "columns": [pt(a), pt(b)]}


def main():
    files = sorted(TESTS.glob("*/*_zadani.pdf"))
    with ThreadPoolExecutor(4) as pool:
        found = list(pool.map(analyse, files))
    data = {}
    for pdf, res in zip(files, found):
        if res:
            data[f"tests/{pdf.relative_to(TESTS).as_posix()}"] = res
        else:
            print(f"bez sloupců: {pdf.name}", file=sys.stderr)
    OUT.parent.mkdir(exist_ok=True)
    body = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in data.items())
    OUT.write_text("{\n" + body + "\n}\n")
    print(f"{len(data)}/{len(files)} testů")


main()
