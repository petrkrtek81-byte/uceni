"""Polohy políček v oficiálních záznamových arších.

Většina archů nemá čitelný text, políčka se proto hledají v obrázku: bílé
čtverečky (křížky) a bílé obdélníky (psané odpovědi). K úlohám se přiřadí podle
pořadí a kontroluje se, že sedí počty i nabídka písmen.
"""
import os
import subprocess
import tempfile

import numpy as np
from PIL import Image
from scipy import ndimage

PX = 3  # bodů obrazu na jeden bod PDF


def pages(pdf):
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["pdftoppm", "-r", str(72 * PX), "-gray", pdf, f"{tmp}/p"], check=True, capture_output=True)
        return [np.array(Image.open(f"{tmp}/{f}")) for f in sorted(os.listdir(tmp))]


def labels_in(img, box):
    """Čísla podúloh („3.1“) vytištěná uvnitř obdélníku: [(x, y)]."""
    x0, y0, x1, y1 = [round(v * PX) for v in box]
    crop = img[y0 + 3 : y1 - 3, x0 + 3 : x1 - 3] < 150
    lab, _ = ndimage.label(crop, np.ones((3, 3)))
    glyphs = sorted(
        ((s[1].start / PX, s[0].start / PX, s[1].stop / PX, s[0].stop / PX) for s in ndimage.find_objects(lab)),
    )
    digit = lambda g: 4 <= g[3] - g[1] <= 8.5 and 0.8 <= g[2] - g[0] <= 6  # noqa: E731
    dot = lambda g: g[3] - g[1] <= 2 and g[2] - g[0] <= 2  # noqa: E731
    out = []
    for g in glyphs:
        if not dot(g):
            continue
        near = lambda h: digit(h) and abs(h[3] - g[3]) <= 1  # noqa: E731
        before = [h for h in glyphs if near(h) and 0 <= g[0] - h[2] < 2]
        after = [h for h in glyphs if near(h) and 0 <= h[0] - g[2] < 2]
        if before and after:
            first = before[0]
            more = [h for h in glyphs if near(h) and 0 <= first[0] - h[2] < 2]
            start = more[0] if more else first
            out.append((x0 / PX + start[0] + 1, y0 / PX + start[1] + 1))
    return sorted(out, key=lambda p: (round(p[1] / 6), p[0]))


def find(img, blur=7, limit=251):
    """(řádky křížků, obdélníky) na straně; souřadnice v bodech PDF."""
    white = ndimage.uniform_filter(img.astype(float), blur) > limit
    lab, _ = ndimage.label(white)
    small, big = [], []
    for i, s in enumerate(ndimage.find_objects(lab), 1):
        h, w = [(q.stop - q.start) / PX for q in s]
        x, y = s[1].start / PX, s[0].start / PX
        comp = lab[s] == i
        if 5 <= h <= 17 and 5 <= w <= 17 and abs(h - w) < 3 and comp.mean() > 0.93:
            small.append((x - 1, y - 1, x + w + 1, y + h + 1))
        elif h >= 15 and w >= 45 and h < 700:
            sides = [comp[1].mean(), comp[-2].mean(), comp[:, 1].mean(), comp[:, -2].mean()]
            if min(sides[1], sides[3]) > 0.8 and sides[0] > 0.35 and sides[2] > 0.35:
                big.append((x - 1, y - 1, x + w + 1, y + h + 1))
    rows = []
    for b in sorted(small, key=lambda b: (round(b[1] / 4), b[0])):
        for r in rows:
            if abs(r[-1][1] - b[1]) < 3 and 0 < b[0] - r[-1][0] < 26:
                r.append(b)
                break
        else:
            rows.append([b])
    return [r for r in rows if len(r) > 1], big


def touch(a, b):
    """Políčka „podmět/přísudek“ a buňky tabulky na sebe navazují a patří k jedné úloze."""
    over = lambda i, j: min(a[j], b[j]) - max(a[i], b[i])  # noqa: E731
    below = abs(a[1] - b[3]) < 4 or abs(b[1] - a[3]) < 4
    beside = abs(a[0] - b[2]) < 4 or abs(b[0] - a[2]) < 4
    return below and over(0, 2) > 20 or beside and over(1, 3) > 8


def join(rects):
    out = []
    for q in rects:
        hit = [o for o in out if any(touch(q, z) for z in o)]
        out = [o for o in out if o not in hit] + [sum(hit, []) + [q]]
    return [(min(z[0] for z in o), min(z[1] for z in o), max(z[2] for z in o), max(z[3] for z in o)) for o in out]


def split(box, marks):
    """Rozdělí společný obdélník na části podle čísel podúloh."""
    lines = []
    for x, y in marks:
        if lines and abs(lines[-1][0][1] - y) < 8:
            lines[-1].append((x, y))
        else:
            lines.append([(x, y)])
    out = []
    for n, line in enumerate(lines):
        top = box[1] if n == 0 else min(y for _, y in line) - 3
        bottom = min(y for _, y in lines[n + 1]) - 3 if n + 1 < len(lines) else box[3]
        for k, (x, _) in enumerate(line):
            out.append((box[0] if k == 0 else x - 3, top, line[k + 1][0] - 3 if k + 1 < len(line) else box[2], bottom))
    return out


def attempt(imgs, items, czech, **how):
    rows, big = [], []
    for p, img in enumerate(imgs):
        found, rects = find(img, **how)
        middle = img.shape[1] / PX / 2
        # Hlavička: jméno, evidenční číslo a „List 1 ze 2“.
        rects = [r for r in rects if r[2] - r[0] < 500 and not (r[3] - r[1] < 26 and r[1] < (180 if p == 0 else 110))]
        inside = lambda a, b: a != b and a[0] >= b[0] and a[1] >= b[1] and a[2] <= b[2] and a[3] <= b[3]  # noqa: E731
        rects = [r for r in rects if not any(inside(r, o) for o in rects)]
        if czech:
            rects = join(rects)
        rows += [(p, r[0][0] > middle - 20, r[0][1], r) for r in found]
        for r in rects:
            order = ((r[0] + r[2]) / 2 > middle, r[1]) if czech else (round(r[1] / 8), r[0])
            big.append((p, *order, r, labels_in(img, r)))
    rows.sort(key=lambda r: r[:3])
    big.sort(key=lambda r: r[:3])
    choices = [i for i in items if i["t"] in ("an", "volba")]
    counts = [2 if i["t"] == "an" else ord(i["z"]) - 64 for i in choices]
    if counts != [len(r[3]) for r in rows]:
        return None
    out = {i["id"]: (r[0], r[3][0][0], r[3][0][1], r[3][-1][2], r[3][-1][3]) for i, r in zip(choices, rows)}
    left = [i for i in items if i not in choices]
    for p, _, _, box, marks in big:
        if not left:
            return None
        top = left[0]["id"].split(".")[0]
        same = [i for i in left if i["id"].split(".")[0] == top]
        drawn = left[0]["t"] == "rys"
        n = min(max(1, len(marks)), len(same))
        if n > 1 and not drawn and n != len(marks):
            return None
        areas = [box] * n if drawn or n == 1 else split(box, marks)
        for item, area in zip(left[:n], areas):
            out[item["id"]] = (p, *area)
        left = left[n:]
    return None if left else out


def locate(pdf, items, czech):
    """{id: [strana, x0, y0, x1, y1]}; u křížků je to celá řada čtverečků."""
    imgs = pages(pdf)
    for blur in (7, 9, 5, 11):
        for limit in (251, 253, 249, 254):
            found = attempt(imgs, items, czech, blur=blur, limit=limit)
            if found:
                return {k: [v[0], *(round(n) for n in v[1:])] for k, v in found.items()}
    raise SystemExit(f"{pdf}: políčka archu nesedí na úlohy")
