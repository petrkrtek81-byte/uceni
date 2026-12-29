"""Z přečtených klíčů udělá odpovědi, podle kterých aplikace kontroluje záznamový arch."""
import collections, json, os, re

from klice import read_key

HERE = os.path.dirname(os.path.abspath(__file__))
# Vysvětlivky pod odpovědí v téže buňce
NOTE = re.compile(r"\s*(Za chybu|Za každý|Zápis|Záměna|Příklad|Body lze|Bod lze|Bod je|ZSD|Jsou-li|Je-li|Je třeba|Aby byl|Toleruje|Tolerují|Větný člen|Výsledek musí|Součin může|Přípustn|Závěr|Základní|Uznáv|Po |Obě |Pokud|a (správný )?postup|\(resp\.|, resp\.|, příp\.|resp\.|nebo ekvivalentní).*", re.S)


# Písmena, která klíče z let 2019 a 2020 mají v textu pod jinými kódy
GLYPHS = str.maketrans("ƎĢēƽŸě", "řěčůňď")


def by_hand():
    out, test = {}, None
    for line in open(os.path.join(HERE, "klice-rucne.txt"), encoding="utf-8"):
        if m := re.match(r"# (\S+-\S+)$", line.strip()):
            test = out.setdefault(m[1], {})
        elif not line.startswith("#"):
            test.update(p.split("=", 1) for p in line.strip().split(" | "))
    return out


def lines_of(words, gap):
    rows = []
    for w in sorted(words, key=lambda w: (w[1] + w[3]) / 2):
        mid = (w[1] + w[3]) / 2
        if rows and mid - rows[-1][0] < gap:
            rows[-1][1].append(w)
        else:
            rows.append((mid, [w]))
    return [(m, sorted(ws)) for m, ws in rows]


def plain(words):
    return " ".join(w[4] for _, ws in lines_of(words, 4) for w in ws)


def formula(words):
    """Složí řádek i se zlomky (čitatel nad, jmenovatel pod) a mocninami."""
    rows = lines_of(words, 2.5)
    if not rows:
        return ""
    loud = [r for r in rows if any(re.search(r"[=a-zá-ž]{2,}|[=−+-]", w[4]) for w in r[1])]
    if loud:
        mid, base = max(loud, key=lambda r: len(r[1]))
    elif len(rows) == 2 and all(len(ws) <= 2 for _, ws in rows):
        mid, base = (rows[0][0] + rows[1][0]) / 2, []
    else:
        mid, base = rows[1] if len(rows) == 3 else max(rows, key=lambda r: len(r[1]))
    parts = [(w[0], w[4]) for w in base]
    up = [w for m, ws in rows if m < mid for w in ws]
    down = [w for m, ws in rows if m > mid for w in ws]
    for u in sorted(up):
        under = [d for d in down if d[0] < u[2] + 2 and d[2] > u[0] - 2]
        down = [d for d in down if d not in under]
        parts.append((u[0], f"{u[4]}/{under[0][4]}" if under else "^" + u[4]))
    if down:
        return None
    text = " ".join(t for _, t in sorted(parts))
    text = re.sub(r" \^2\b", "²", text)
    text = re.sub(r" \^3\b", "³", text)
    return None if "^" in text else re.sub(r"\b(c|d|m|k)?m ([23])$", lambda m: (m[1] or "") + "m" + "²³"[int(m[2]) - 2], text)


def clean(text):
    return re.sub(r"[\s\x00-\x1f\xa0]+", " ", text).strip()


def points(text):
    text = clean(text)
    return int(m[1]) if (m := re.search(r"(\d+) ?b", text) or re.match(r"(\d)\b", text)) else 0


def score(items, cells, math, hand):
    """Ke každé úloze přidá body „m“, u skupin (např. 4 podúlohy 2 b.) stupnici podle počtu správných."""
    groups, out, scale = {}, [], {}
    for i in items:
        groups.setdefault(i["id"].split(".")[0], []).append(i)
    for top, group in groups.items():
        size, kinds = len(group), {i["t"] for i in group}
        ids = [top, *(i["id"] for i in group)]
        near = clean(" ".join(cells[t].points for t in dict.fromkeys(ids) if t in cells))
        most = points(cells[top].points) if top in cells else 0
        if size == 1:
            group[0]["m"] = int(hand.get(ids[1] + "b", 0)) or (0 if ids[1] in hand and not math else most) or 1
        elif kinds == {"an"} and not math:
            scale[top] = [0, 0, 0, 1, 2]
        elif kinds == {"volba"} and not math:
            scale[top] = [0] * size + [3] if size > 4 else list(range(size + 1))
        elif not math:
            steps = {int(a): int(b) for a, b in re.findall(r"(\d) podúloh\w* (\d) ?b", near)}
            if max(steps, default=0) == size:
                scale[top] = [steps.get(n, 0) for n in range(size + 1)]
            for i in group if top not in scale else []:
                i["m"] = int(hand.get(i["id"] + "b", 0)) or int(i["id"] in hand) or points(cells[i["id"]].points if i["id"] in cells else "") or 1
        else:
            steps = {int(a): int(b) for a, b in re.findall(r"(\d) podúloh\w* (\d) ?b", near)}
            each = [int(hand.get(i["id"] + "b", 0)) or points(cells[i["id"]].points if i["id"] in cells else "") for i in group]
            if max(steps, default=0) == size:
                scale[top] = [steps.get(n, 0) for n in range(size + 1)]
            elif kinds == {"rys"} and (sum(each) != most or 0 in each):
                # Rýsování s jedním společným hodnocením zůstane jako jedna úloha.
                k = next((i["k"] for i in group if "k" in i), None)
                group = [{"id": top, "t": "rys", "a": "", **({"k": k} if k else {}), "m": most}]
            else:
                for i, m in zip(group, each):
                    i["m"] = m
        out += group
    return out, scale


def answers(pdf, test, tasks, bodies, hand):
    """{'u': [úlohy], 's': bodování skupin}; úloha = id, místo v klíči, typ, odpověď a body."""
    math = test.startswith("mat")
    cells = {}
    for c in read_key(pdf):
        if c[0] != "CHYBA" and c.id not in cells:
            cells[c.id] = c
    leaves = [t for t in tasks if not any(o.startswith(t + ".") for o in tasks)]
    out = []
    for tid in leaves:
        top = tid.split(".")[0]
        cell = cells.get(tid)
        written = hand.get(tid)
        if written is not None:
            text = written
        elif cell is None:
            text = ""
        elif math:
            words = cell.text
            for _, ws in lines_of(words, 2.5):
                # „a (správný) postup řešení“ stojí vedle výsledku, zbytek výsledku je pod ním
                for n, w in enumerate(ws):
                    if w[4] == "a" and re.match("a (správný )?postup", " ".join(x[4] for x in ws[n:])):
                        words = [x for x in words if x not in ws[n:]]
            stop = [i for i, (_, ws) in enumerate(lines_of(words, 2.5)) if NOTE.match(" " + " ".join(w[4] for w in ws)) and i > 0]
            if stop:
                limit = lines_of(words, 2.5)[stop[0]][0] - 2
                words = [w for w in words if (w[1] + w[3]) / 2 < limit]
            text = formula(words)
        else:
            text = clean(plain(cell.text).translate(GLYPHS if re.search("2019|2020-il", test) else {}))
        text = NOTE.sub("", " " + (text or "")).strip(' ,;"')
        item = {"id": tid}
        if cell:
            item["k"] = [cell.page, *(round(v, 1) for v in cell.box)]
        yes = {"ANO": "A", "NE": "N", "N": "N"}
        own = " ".join([bodies.get(top, "")] + [bodies.get(t, "") for t in tasks if t.startswith(top + ".")])
        if re.fullmatch("ANO|NE", text) or math and re.fullmatch("A|N", text) and any(
            r_ == "N" or "pravdivé (A)" in own for r_ in [text] + [hand.get(t) or plain(cells[t].text) if t in cells else hand.get(t, "") for t in leaves if t.split(".")[0] == top]
        ):
            item.update(t="an", a=yes.get(text, "A"))
        elif re.fullmatch("[A-F]", text):
            offered = re.findall(r"(?:^| )([A-F])\) ", own)
            last = max(offered, default="F" if "." in tid else "E" if math else "D")
            item.update(t="volba", a=text, z=max(last, text, "D" if "." not in tid else "C"))
        elif math and (top in ("9", "10") or not text):
            item.update(t="rys" if top in ("8", "9", "10") else "sam", a="")
        elif not text:
            item.update(t="sam", a="")
        elif not math and (tid + "b" in hand if written else cell and re.search(r"\d chyb", clean(cell.points))) and re.search("[,;]", text) and not re.search(r" [–-] |: ", text):
            item.update(t="slova", a=text)
        else:
            item.update(t="text", a=text)
        out.append(item)
    out, scale = score(out, cells, math, hand)
    total = sum(i.get("m", 0) for i in out) + sum(s[-1] for s in scale.values())
    if total != 50:
        raise SystemExit(f"{test}: součet bodů v klíči je {total}, ne 50")
    return {"u": out, "s": scale}


# Téma úlohy podle čísla pravidla v pravidla.py; názvy jsou stejné jako v src/lib/check.ts
TOPICS = {
    "cestina": {
        "Větné členy a souvětí": [0, 1, *range(25, 34)],
        "Pravopis": [7, 8, 9, 45],
        "Literatura a sloh": [3, 37, 38, 39],
        "Řazení a stavba textu": [10, 11],
        "Tvary slov a slovní druhy": [6, *range(18, 25), 34, 35],
        "Význam a tvoření slov": [2, 4, 5, *range(12, 18), 36, 40, 41, 42, 43],
        "Porozumění textu": [None, 44, 46, 47, 48, 49],
    },
    "matematika": {
        "Rovnice a soustavy": [0, 1],
        "Výrazy a mnohočleny": [2, 3, 4, 5, 8],
        "Čísla a zlomky": [6, 16, 20, 23],
        "Rýsování": [7],
        "Poměr a procenta": [9, 10],
        "Úhly a rovinné útvary": [11],
        "Tělesa": [12],
        "Obvody a obsahy": [13, 14],
        "Řady a logika": [15],
        "Grafy a tabulky": [17],
        "Slovní úlohy": [None, 18, 19, 21, 22],
    },
}


def save(folder, sheets):
    """Přidá téma (o) a druh úlohy (d) a zapíše testy i seznam druhů pro náhradní úlohy."""
    topic = {(s, n): t for s, topics in TOPICS.items() for t, ns in topics.items() for n in ns}
    usual = collections.defaultdict(collections.Counter)
    for test, (sheet, kinds) in sheets.items():
        for i in sheet["u"]:
            if kinds.get(i["id"]) is not None:
                usual[test.split("-")[0], i["id"].split(".")[0]][kinds[i["id"]]] += 1
    index = collections.defaultdict(dict)
    for test, (sheet, kinds) in sorted(sheets.items()):
        subject = test.split("-")[0]
        for i in sheet["u"]:
            # U PDF bez čitelného textu platí druh, který má úloha s tímhle číslem nejčastěji.
            common = usual[subject, i["id"].split(".")[0]].most_common(1)
            kind = kinds.get(i["id"])
            if i["t"] == "rys":
                kind = 7
            elif kind is None and common:
                kind = common[0][0]
            i["o"] = topic[subject, kind]
            i["d"] = -1 if kind is None else kind
            place = index[subject].setdefault(f'{i["d"]}{i["t"]}', [])
            if [test, i["id"].split(".")[0]] not in place:
                place.append([test, i["id"].split(".")[0]])
        write(folder, test, sheet)
    write(folder, "druhy", index)


def write(folder, name, data):
    with open(os.path.join(folder, name + ".json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
