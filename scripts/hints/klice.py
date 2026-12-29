"""Přečte tabulku z klíče správných řešení: odpověď, body a místo na stránce.

Buňky se poznají podle čar v obrázku strany, text se bere z PDF.
"""
import collections, glob, html, re, subprocess, tempfile, unicodedata
from PIL import Image

WORD = re.compile(r'<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">(.*?)</word>')
K = 2  # bodů obrázku na bod PDF

Cell = collections.namedtuple("Cell", "id page box text points")


def runs(flags, least):
    out, start = [], None
    for i, on in enumerate(list(flags) + [False]):
        if on and start is None:
            start = i
        elif not on and start is not None:
            if i - start >= least:
                out.append((start, i))
            start = None
    return out


def middle(groups):
    return [(a + b) / 2 / K for a, b in groups]


def grid(im):
    """Svislé čáry tabulky a funkce, která vrátí vodorovné čáry v daném sloupci."""
    w, h = im.size
    px = im.load()
    dark = lambda x, y: px[x, y] < 150
    def horizontal(x0, x1):
        xs = range(int(x0 * K) + 6, int(x1 * K) - 6, 3)
        return middle(runs([sum(dark(x, y) for x in xs) > 0.93 * len(xs) for y in range(h)], 1))
    cols = []
    for x in range(20, w - 20):
        longest = max((b - a for a, b in runs((dark(x, y) for y in range(0, h)), 60)), default=0)
        cols.append(longest)
    top = max(cols, default=0)
    vertical = middle(runs([c > 0.35 * top and c > 60 for c in cols], 1))
    return [v + 20 / K for v in vertical], horizontal


def read_key(pdf):
    raw = subprocess.run(["pdftotext", "-bbox-layout", pdf, "-"], capture_output=True, text=True, check=True).stdout
    pages = raw.split("<page ")[1:]
    out = []
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["pdftoppm", "-r", str(72 * K), "-gray", pdf, tmp + "/p"], check=True)
        images = [Image.open(f) for f in sorted(glob.glob(tmp + "/p*"))]
        for page, (chunk, im) in enumerate(zip(pages, images)):
            words = [(float(a), float(b), float(c), float(d), unicodedata.normalize("NFKC", html.unescape(t)))
                     for a, b, c, d, t in WORD.findall(chunk) if float(d) - float(b) < 24]
            v, horizontal = grid(im)
            ids = [w for w in words if re.match(r"\d{1,2}(\.\d)?$", w[4])]
            if len(v) < 4:
                out.append(("CHYBA", page, v)); continue
            left, a, b = v[0], v[1], v[-2]
            first, mid = horizontal(left, a), horizontal(a, b)
            for w in ids:
                y = (w[1] + w[3]) / 2
                if not left - 2 < w[0] < a:
                    continue
                y0 = max((l for l in first if l < y), default=None)
                y1 = min((l for l in first if l > y), default=None)
                if y0 is None or y1 is None:
                    continue
                m1 = min((l for l in mid if l > y0 + 5), default=y1)
                inside = [x for x in words if a - 1 < x[0] < b and y0 - 1 < (x[1] + x[3]) / 2 < m1 + 1]
                points = " ".join(x[4] for x in sorted((x for x in words if x[0] > b and y0 - 1 < (x[1] + x[3]) / 2 < y1 + 1), key=lambda x: (round(x[1] / 3), x[0])))
                out.append(Cell(w[4], page, (a, y0, b, m1), inside, points))
    return out
