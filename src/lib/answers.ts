/** Porovnání odpovědi ze záznamového archu s klíčem. Nic se nikam neposílá. */

export type Verdict =
  | "yes"
  | "no"
  /** Aplikace si není jistá (jiný zápis, delší věta); rozhodne člověk podle klíče. */
  | "ask";

const DIGITS: Record<string, string> = { "²": "2", "³": "3" };

function tidy(s: string): string {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[−–—‒]/g, "-")
    .replace(/∶/g, ":")
    .replace(/[⋅·×*•]/g, "*")
    .replace(/\^/g, "")
    .replace(/[²³]/g, (c) => DIGITS[c])
    .replace(/(\d)\.(\d)(?!\d{2}(\D|$))/g, "$1,$2")
    .replace(/(\d)[ \u00a0](?=\d{3}(\D|$))/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// ------------------------------------------------------------------ výrazy

/** Dosadí za proměnné a spočítá; null, když to není výraz. */
function evaluate(source: string, vars: Record<string, number>): number | null {
  const s = source.replace(/\s/g, "").replace(/,/g, ".").replace(/÷/g, "/");
  let i = 0;
  const fail = () => {
    throw new Error("není výraz");
  };
  const atom = (): number => {
    let v: number;
    if (s[i] === "(") {
      i++;
      v = sum();
      if (s[i++] !== ")") fail();
    } else {
      const num = /^\d+(\.\d+)?/.exec(s.slice(i));
      if (num) {
        i += num[0].length;
        return Number(num[0]);
      }
      if (!/[a-z]/.test(s[i] ?? "")) fail();
      v = vars[s[i++]];
    }
    // Mocnina: x², x2 i (a + b)2
    if (/[23]/.test(s[i] ?? "") && !/[\d.]/.test(s[i + 1] ?? "")) v **= Number(s[i++]);
    return v;
  };
  const product = (): number => {
    let v = atom();
    while (i < s.length && !/[+\-)]/.test(s[i])) {
      const op = s[i];
      if (op === "*" || op === "/" || op === ":") i++;
      const next = atom();
      v = op === "/" || op === ":" ? v / next : v * next;
    }
    return v;
  };
  const sum = (): number => {
    let v = 0;
    let sign = 1;
    if (s[i] === "-" || s[i] === "+") sign = s[i++] === "-" ? -1 : 1;
    v = sign * product();
    while (s[i] === "+" || s[i] === "-") {
      const minus = s[i++] === "-";
      v += (minus ? -1 : 1) * product();
    }
    return v;
  };
  try {
    const v = sum();
    return i === s.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

function sameExpression(a: string, b: string): boolean | null {
  let equal = true;
  for (const seed of [0.37, 1.71, 2.93]) {
    const vars = Object.fromEntries(
      [..."abcdefghijklmnopqrstuvwxyz"].map((c, n) => [c, seed + ((n * 7) % 11) * 0.613]),
    );
    const x = evaluate(a, vars);
    const y = evaluate(b, vars);
    if (x === null || y === null) return null;
    if (Math.abs(x - y) > 1e-6 * Math.max(1, Math.abs(x))) equal = false;
  }
  return equal;
}

// -------------------------------------------------------------- matematika

const NUMBER = /-?\s?\d+(?:,\d+)?(?:\s?\/\s?\d+)?/g;
const numbers = (s: string) => (s.match(NUMBER) ?? []).map((n) => n.replace(/\s/g, ""));
const UNIT = /(?:^|[\d\s])(km\/h|m\/s|[kcdm]?m[23]?|kg|[mk]?g|h?l|ml|t|kč|min|h|s|%|°)(?=$|[\s,;.])/g;
const units = (s: string) => [...s.matchAll(UNIT)].map((m) => m[1]);
const value = (n: string) => {
  const [a, b] = n.replace(/,/g, ".").split("/").map(Number);
  return b === undefined ? a : a / b;
};

function sameNumber(want: string, got: string) {
  if (Math.abs(value(want) - value(got)) > 1e-9) return false;
  // Zlomek musí být v základním tvaru jako v klíči.
  return !(want.includes("/") && got.includes("/") && want !== got);
}

export function compareMath(expected: string, given: string): Verdict {
  const want = tidy(expected);
  const got = tidy(given);
  const bare = (s: string) => s.replace(/[\s*()]/g, "");
  if (want.replace(/[\s*]/g, "") === got.replace(/[\s*]/g, "")) return "yes";

  if (/řešení/.test(want)) {
    const plain = got.normalize("NFD").replace(/[\u0300-\u036f\s]/g, "");
    if (want.includes("nemá")) return /nema|zadne|∅/.test(plain) ? "yes" : /\d/.test(plain) ? "no" : "ask";
    return /nekonecn/.test(plain) ? "yes" : "ask";
  }

  // „x = 5“ i jen „5“; u soustavy se porovnají čísla v pořadí.
  const name = /^[a-zα-ω] ?= ?/;
  const w = want.replace(name, "");
  const g = got.replace(name, "");
  const named = name.test(want) && /[a-z] ?= ?/.test(w);

  const quantity = /^(?:(?:o|na|za|po|ve?) )?-? ?\d+(?:,\d+)?(?:\/\d+)?(?:$|[\s.°%:;]|\p{L}{2,})/u;
  const algebra = /(^|[^\p{L}])[a-z]([^\p{L}]|$)/u.test(w.replace(UNIT, " ").replace(/^(o|v) /, ""));

  if (!named && !algebra && quantity.test(w) && !/=/.test(w)) {
    const strip = (s: string) => s.replace(/([kcdm]?m)[23]\b/g, "$1");
    const wn = numbers(strip(w));
    let gn = numbers(strip(g));
    // „5, 19“ psané jako „5,19“
    if (wn.length > 1 && gn.length < wn.length && !wn.some((n) => n.includes(","))) {
      gn = strip(g).match(/-?\d+/g) ?? [];
    }
    if (gn.length === 0) return "ask";
    if (/ nebo /.test(w)) return wn.some((n) => gn.length === 1 && sameNumber(n, gn[0])) ? "yes" : "no";
    const wu = units(w);
    const gu = units(g);
    if (gu.length > 0 && wu.length > 0 && gu[0] !== wu[0]) return "ask";
    if (gn.length !== wn.length) return "no";
    const list = /;|, /.test(w) && !/:/.test(w);
    const order = (l: string[]) => (list ? [...l].sort((a, b) => value(a) - value(b)) : l);
    const [a, b] = [order(wn), order(gn)];
    return a.every((n, i) => sameNumber(n, b[i])) ? "yes" : "no";
  }
  if (named) {
    const pick = (s: string) =>
      [...s.matchAll(/([a-z]) ?= ?(-? ?\d+(?:,\d+)?(?:\/\d+)?)/g)].map((m) => [m[1], m[2].replace(/\s/g, "")]);
    const need = pick(want);
    let have = pick(got);
    if (have.length === 0) have = numbers(got).map((n, i) => [need[i]?.[0] ?? "", n]);
    if (have.length !== need.length) return have.length ? "no" : "ask";
    return need.every(([v, n]) => have.some(([hv, hn]) => hv === v && sameNumber(n, hn))) ? "yes" : "no";
  }
  if (algebra && !/=/.test(w)) {
    const same = sameExpression(w, g);
    if (same === null) return "ask";
    if (!same) return "no";
    // Stejná hodnota, ale jiný tvar (nerozloženo, nesečteno) posoudí člověk.
    return want.includes("(") === got.includes("(") && bare(want).length + 2 >= bare(got).length
      ? "yes"
      : "ask";
  }
  return "ask";
}

// ----------------------------------------------------------------- čeština

const word = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[„“”"'.!?]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** „objednala (jsem)“ a „mě/mne“ → všechny uznávané zápisy. */
function variants(expected: string): string[] {
  const alt = expected.split("/").flatMap((p) => [p.replace(/\([^)]*\)/g, " "), p.replace(/[()]/g, "")]);
  return [...new Set(alt.map(word))].filter(Boolean);
}

const listOf = (s: string) => {
  const parts = s.split(/[,;\n]+/).map(word).filter(Boolean);
  return parts.length > 1 ? parts : word(s).split(" ").filter(Boolean);
};

/** Vypisování slov: každé chybějící i navíc zapsané slovo je jedna chyba. */
export function wordMistakes(expected: string, given: string): number {
  const need = expected.split(/[,;]/).map(variants);
  const got = [...new Set(listOf(given))];
  const missing = need.filter((v) => !v.some((x) => got.includes(x))).length;
  const extra = got.filter((x) => !need.some((v) => v.includes(x))).length;
  return missing + extra;
}

export function compareText(expected: string, given: string): Verdict {
  const open = /^např/.test(expected);
  const want = expected.replace(/^např\. ?/, "");
  const got = word(given);
  const list = open ? want.split(/, /) : [want];
  if (list.some((w) => variants(w).includes(got))) return "yes";
  if (open) return "ask";
  // Větné členy a víc slov: na popiscích a pořadí nezáleží.
  const bag = (s: string) =>
    word(s.replace(/podmět|přísudek|[:;,–()-]/gi, " "))
      .split(" ")
      .sort()
      .join(" ");
  if (bag(want) === bag(given) || variants(want).some((v) => bag(v) === bag(given))) return "yes";
  return /[:;,–/(]/.test(want) || want.split(" ").length > 2 ? "ask" : "no";
}
