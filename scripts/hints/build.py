#!/usr/bin/env python3
"""Vyrobí public/rady/<test>.json (kde která úloha na stránce je a rady k ní)
a public/odpovedi/<test>.json (správné odpovědi a body z klíče pro záznamový arch).

Použití: python3 scripts/hints/build.py   (potřebuje poppler-utils a Pillow)
Rady k jednotlivým úlohám jsou v *.txt, rady podle typu otázky v pravidla.py.
"""
import concurrent.futures, glob, html, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import archy, odpovedi  # noqa: E402
from pravidla import CESTINA, CESTINA_JINE, MATEMATIKA, MATEMATIKA_JINE  # noqa: E402

WORD = re.compile(r'<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">(.*?)</word>')


def read_lines(pdf):
    out = subprocess.run(["pdftotext", "-bbox-layout", pdf, "-"], capture_output=True, text=True, check=True).stdout
    lines = []
    for page, chunk in enumerate(out.split("<page ")[1:]):
        words = [(float(a), float(b), float(d), html.unescape(t)) for a, b, c, d, t in WORD.findall(chunk)
                 # Šikmý vodoznak „informace veřejně nepřístupná…“ má vysoká slova.
                 if float(d) - float(b) < 24]
        words.sort(key=lambda w: ((w[1] + w[2]) / 2, w[0]))
        rows = []
        for w in words:
            mid = (w[1] + w[2]) / 2
            row = next((r for r in rows[-4:] if abs(r["m"] - mid) < 3.5), None)
            if row is None:
                rows.append(row := {"m": mid, "w": []})
            row["w"].append(w)
        for r in rows:
            r["w"].sort()
            text = " ".join(w[3] for w in r["w"])
            lines.append((page, min(w[1] for w in r["w"]), r["w"][0][0], text))
    return lines


def find_tasks(lines, subject):
    """[(id, strana, y, text, úvod, místo čísla)] v pořadí; `id` skupiny („6“) stojí před podúlohami („6.1“)."""
    count = next((int(m[1]) for l in lines[:40] if (m := re.search(r"Počet úloh: *(\d+)", l[3]))), 0)
    left = 84 if subject == "cestina" else 73
    marks, want, intro, spots = [], 1, None, {}
    for i, (page, y, x, text) in enumerate(lines):
        if page == 0 or y > 800:
            continue
        m = re.match(r"VÝCHOZÍ.*K ÚLO(?:ZE|HÁM|HÁCH) *(\d+)(?: *[–-] *(\d+))?", text)
        if m:
            intro = (i, page, y, int(m[1]), int(m[2] or m[1]))
            marks.append((i, "intro", page, y))
            continue
        # „2 2“: číslo úlohy se v jednom testu rozpadlo na dvě
        text = re.sub(rf"^{want // 10} {want % 10} (?=[A-ZÁ-Ž])", f"{want} ", text) if want > 9 else text
        head = text.split(" ")[0]
        if head == str(want) and x < left and want <= count:
            only = intro and intro[3] == intro[4] == want
            marks.append((i, head, intro[1] if only else page, intro[2] if only else y))
            if only:  # úloha začíná výchozím textem, číslo je až pod ním
                spots[head] = [page, round(y)]
            want += 1
        elif (m := re.match(r"(\d+)\.(\d)$", head)) and int(m[1]) == want - 1 and x < 125:
            marks.append((i, head, page, y))
    if want - 1 != count:
        raise SystemExit(f"Nalezeno {want - 1} úloh místo {count}")
    tasks = []
    for n, (i, tid, page, y) in enumerate(marks):
        end = marks[n + 1][0] if n + 1 < len(marks) else len(lines)
        if tid == "intro":
            if marks[n + 1][2:] != (page, y):  # společný text k více úlohám
                tasks.append(("", page, y, "", "", None))
        else:
            body = " ".join(l[3] for l in lines[i:end] if not re.match(r"^(max\. )?\d+( bod\w*)?$", l[3]))
            body = re.split("ZKONTROLUJTE|Druhé mocniny", body)[0]
            start = next((marks[k][0] for k in range(n - 1, max(n - 3, -1), -1) if marks[k][1] == "intro"), i)
            tasks.append((tid, page, y, body, " ".join(l[3] for l in lines[start:i]), spots.get(tid)))
    return tasks


def by_type(subject, own, group, options, intro):
    """(číslo pravidla, rady). Napřed co nejpřesnější text, naposled obecný."""
    if subject == "cestina":
        # Rozhoduje otázka; věty k posouzení a nabídka odpovědí by pletly.
        question = re.split(r" A\) ", group)[0]
        if re.search("řiřaďte", question):
            question += " " + options
        elif re.search(r"tvrzení (?!.*(vyplývá|odpovídá)).*pravdivé", question):
            question = " ".join(re.split(r" A\) ", group)[1:]) or question
        texts = [question, own]
        rules, other = CESTINA, CESTINA_JINE
    else:
        texts = [own, group, intro]
        rules, other = MATEMATIKA, MATEMATIKA_JINE
    for text in texts:
        for number, (pattern, hints) in enumerate(rules):
            if text and re.search(pattern, text):
                return number, hints
    return None, other


def read_written():
    """Ručně psané rady: {test: {id: (strana, y, [rady])}}"""
    out, test = {}, None
    for path in sorted(glob.glob(os.path.join(HERE, "matematika-*.txt"))):
        for line in open(path, encoding="utf-8"):
            line = line.rstrip("\n")
            if line.startswith("# "):
                test = out.setdefault(line[2:], {})
            elif line:
                # Svislítko je i v zápisu délky |AB|, proto dělí jen za koncem věty.
                head, _, rest = line.partition("|")
                hints = re.split(r"(?<=[.?!…])\|", rest) if rest else []
                m = re.match(r"([\d.]+)(?:@(\d+):(\d+))?$", head)
                if not m or len(hints) == 1 and "@" not in head or len(hints) > 2:
                    raise SystemExit(f"{path}: nečitelný řádek {line[:60]}")
                test[m[1]] = (int(m[2]) if m[2] else None, float(m[3]) if m[3] else None, hints)
    return out


def read_steps():
    """Celé postupy z postupy/<test>.txt: {test: {id: [kroky]}}. Řádek je „úloha|krok|krok“."""
    out = {}
    for path in sorted(glob.glob(os.path.join(HERE, "postupy", "*.txt"))):
        steps = out.setdefault(os.path.basename(path)[:-4], {})
        for line in open(path, encoding="utf-8"):
            head, _, rest = line.strip().partition("|")
            if not head:
                continue
            # Svislítko je i v zápisu délky |AB|, proto dělí jen za koncem věty.
            if not re.fullmatch(r"[\d.]+", head) or not rest or head in steps:
                raise SystemExit(f"{path}: nečitelný řádek {line[:60]}")
            steps[head] = re.split(r"(?<=[.?!…])\|", rest)
    return out


def check_steps(test, steps, items, math):
    """Postup musí mít každá úloha a v matematice v něm musí být výsledek z klíče."""
    ids = {i["id"] for i in items}
    tops = {i.split(".")[0] for i in ids}
    if extra := set(steps) - ids - tops:
        raise SystemExit(f"{test}: postup k neexistující úloze {sorted(extra)}")
    for i in items:
        own = steps.get(i["id"]) or steps.get(i["id"].split(".")[0])
        if not own:
            raise SystemExit(f"{test}: chybí postup k úloze {i['id']}")
        flat = lambda s: re.sub(r"[\s\xa0]", "", s).replace("−", "-").replace("–", "-").replace("⋅", "·").replace("∶", ":").lower()  # noqa: E731
        said = flat(" ".join(own))
        if i["t"] == "volba" and "v" not in i:
            ok = re.search(rf"\b{i['a']}\b", " ".join(own))
        elif i["t"] == "an":
            ok = {"A": "ano", "N": "ne"}[i["a"]] in re.findall(r"\w+", " ".join(own).lower())
        else:
            ok = not math or not i["a"] or flat(i["a"]) in said
        if not ok:
            print(f"{test} {i['id']}: v postupu není výsledek z klíče: {i['a']}")


def fact_boxes(items):
    """Úloha „fakt, nebo domněnka“ má v archu dva čtverečky jako ano/ne."""
    names = ["FAKT", "DOMNĚNKA"]
    for i in items:
        if i["a"] in names:
            i.update(t="volba", z="B", a="AB"[names.index(i["a"])], v=names)


def build(entry, written, key, sheet_file, by_hand, steps):
    subject = entry["subject"]
    test = f'{subject}-{entry["year"]}-{entry["term"]}'
    mine = written.get(test, {})
    if any(v[0] for v in mine.values()):  # PDF bez čitelného textu, polohy jsou zapsané ručně
        tasks = [(tid, page, y, "", "", None) for tid, (page, y, _) in mine.items()]
    else:
        tasks = find_tasks(read_lines(os.path.join(ROOT, "public/tests", subject, entry["suggested_filename"])), subject)
    ids = [t[0] for t in tasks if t[0]]
    unknown = set(mine) - set(ids)
    if unknown:
        raise SystemExit(f"{test}: rady k neexistujícím úlohám {sorted(unknown)}")
    out, used, group, intro, options = [], 0, "", "", ""
    kinds = {}
    for tid, page, y, text, before, spot in tasks:
        if not tid:
            out.append({"id": "", "p": page, "y": round(y), "h": []})
            continue
        if "." not in tid:
            group, intro = text, before
            last = [t[3] for t in tasks if t[0].startswith(tid + ".")][-1:]
            options = " ".join(re.split(r" A\) ", last[0])[1:]) if last else ""
        parent = "." not in tid and any(i.startswith(tid + ".") for i in ids)
        hints = mine.get(tid, (0, 0, []))[2]
        kind, typical = by_type(subject, text, group, options, intro)
        kinds[tid] = kind if text or group else None
        exact = bool(hints)
        if not hints and not (parent and mine):
            hints = typical
        if mine and not exact and not parent:
            raise SystemExit(f"{test}: chybí rada k úloze {tid}")
        used += exact
        out.append({"id": tid, "p": page, "y": round(y), "h": hints, **({"n": spot} if spot else {})})
    pdf = os.path.join(ROOT, "public/tests", subject, key["suggested_filename"])
    sheet = odpovedi.answers(pdf, test, ids, {t[0]: t[3] for t in tasks if t[0]}, by_hand.get(test, {}))
    for item in sheet["u"]:  # tečka krát bývá v PDF znak z vlastní sady písma
        item["a"] = re.sub(r"[\x00-\x1f]", "", item["a"].replace("\uf0d7", "⋅")).strip()
        item["a"] = re.sub(r"\b([cdm]?m) ([23])\b", lambda m: m[1] + "²³"[int(m[2]) - 2], item["a"])
    fact_boxes(sheet["u"])
    if steps:
        check_steps(test, steps, sheet["u"], subject == "matematika")
        for task in out:
            if task["id"] in steps:
                task["s"] = steps[task["id"]]
    with open(os.path.join(ROOT, "public/rady", test + ".json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    places = archy.locate(os.path.join(ROOT, "public/tests", subject, sheet_file["suggested_filename"]), sheet["u"], subject == "cestina")
    for item in sheet["u"]:
        item["r"] = places[item["id"]]
    return test, len(ids), used, sheet, kinds


if __name__ == "__main__":
    for folder in ("rady", "odpovedi"):
        os.makedirs(os.path.join(ROOT, "public", folder), exist_ok=True)
    everything = json.load(open(os.path.join(ROOT, "scripts/cermat_urls.json")))
    name = lambda e: (e["subject"], e["year"], e["term"])  # noqa: E731
    keys = {name(e): e for e in everything if e["kind"] == "klic"}
    sheets = {name(e): e for e in everything if e["kind"] == "arch"}
    written, by_hand, steps = read_written(), odpovedi.by_hand(), read_steps()
    with concurrent.futures.ProcessPoolExecutor(4) as pool:
        jobs = [pool.submit(build, e, written, keys[name(e)], sheets[name(e)], by_hand, steps.get("-".join(map(str, name(e))))) for e in everything if e["kind"] == "zadani"]
        done = [j.result() for j in jobs]
    odpovedi.save(os.path.join(ROOT, "public/odpovedi"), {d[0]: (d[3], d[4]) for d in done})
    print(f"{len(done)} testů, {sum(d[1] for d in done)} úloh, z toho {sum(d[2] for d in done)} s vlastní radou")
