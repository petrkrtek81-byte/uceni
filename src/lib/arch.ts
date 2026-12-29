import type { Subject } from "../types";
import { compareMath, compareText, wordMistakes, type Verdict } from "./answers";
import type { CheckedItem, ItemStatus, TestResult } from "./check";
import type { Rect } from "./pdf";

/** Odpověď z klíče; vyrábí `scripts/hints/build.py`. */
export interface KeyItem {
  id: string;
  /** Místo v klíči: strana a x0, y0, x1, y1 v bodech PDF. */
  k?: [number, number, number, number, number];
  /** Ano/ne, výběr písmene, slova z textu, text, rýsování, jen vlastní posouzení. */
  t: "an" | "volba" | "slova" | "text" | "rys" | "sam";
  a: string;
  /** Poslední nabízené písmeno. */
  z?: string;
  /** Popis políček, když to nejsou písmena. */
  v?: string[];
  /** Políčko v oficiálním archu: strana a x0, y0, x1, y1 v bodech PDF; u křížků celá řada. */
  r: [number, number, number, number, number];
  /** Body; chybí u úloh bodovaných společně. */
  m?: number;
  /** Téma a druh úlohy. */
  o: string;
  d: number;
}

export interface AnswerKey {
  u: KeyItem[];
  /** Body celé úlohy podle počtu správných podúloh. */
  s: Record<string, number[]>;
}

/** Co je zapsané v archu a jak si člověk sám posoudil nejisté odpovědi. */
export interface ArchData {
  a: Record<string, string>;
  s: Record<string, number>;
  /** Otisk psaní tužkou v políčku. */
  w?: Record<string, string>;
  /** Otisk psaní, ke kterému patří potvrzený přepis v `a`. */
  i?: Record<string, string>;
}
export const EMPTY_ARCH: ArchData = { a: {}, s: {} };

export const topOf = (id: string) => id.split(".")[0];
/** Má úloha odpověď, kterou jde zkontrolovat? */
export const isFilled = (arch: ArchData, id: string) => Boolean(arch.a[id]?.trim());
/** Psaní tužkou, které ještě nemá potvrzený přepis. */
export const needsCopy = (arch: ArchData, item: KeyItem) =>
  isWritten(item) && Boolean(arch.w?.[item.id]) && arch.w?.[item.id] !== arch.i?.[item.id];
export const isStarted = (arch: ArchData, id: string) => isFilled(arch, id) || Boolean(arch.w?.[id]);

export const isWritten = (item: KeyItem) => !isChoice(item) && item.t !== "rys";

/** Písmena a ANO/NE se zapisují do celé úlohy najednou, ostatní po podúlohách. */
export const isChoice = (item: KeyItem) => item.t === "an" || item.t === "volba";

async function load<T>(name: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}odpovedi/${name}.json`, { signal });
  if (!res.ok) throw new Error("Záznamový arch se nepodařilo načíst.");
  return res.json();
}
export const loadKey = (testId: string, signal?: AbortSignal) => load<AnswerKey>(testId, signal);

const SHOW: Record<string, string> = { A: "ANO", N: "NE" };
const shown = (item: KeyItem, answer: string) =>
  item.t === "an"
    ? (SHOW[answer] ?? answer)
    : (item.v?.[answer.charCodeAt(0) - 65] ?? answer);

/** Co je u úlohy zapsané, na tlačítku v testu. */
export const tagText = (item: KeyItem, arch: ArchData) => {
  const value = arch.a[item.id]?.trim();
  if (value) return item.v ? shown(item, value)[0] : value;
  return arch.w?.[item.id] ? "✎" : "–";
};

/** Možnosti v řadě křížků: hodnota a popis. */
export const optionsOf = (item: KeyItem): Array<[string, string]> =>
  item.t === "an"
    ? [
        ["A", "ANO"],
        ["N", "NE"],
      ]
    : Array.from({ length: (item.z ?? "D").charCodeAt(0) - 64 }, (_, i) => {
        const l = String.fromCharCode(65 + i);
        return [l, item.v?.[i] ?? l];
      });

function judge(subject: Subject, item: KeyItem, arch: ArchData): Verdict {
  const given = arch.a[item.id]?.trim();
  // Napsané tužkou bez přepisu si člověk posoudí sám.
  if (!given) return arch.w?.[item.id] ? "ask" : "no";
  if (isChoice(item)) return given === item.a ? "yes" : "no";
  if (item.t === "rys" || item.t === "sam") return "ask";
  return subject === "matematika" ? compareMath(item.a, given) : compareText(item.a, given);
}

/** Zkontroluje arch podle klíče. `helped` vrací pořadí rady (od 1), když k úloze byla. */
export function grade(
  subject: Subject,
  key: AnswerKey,
  arch: ArchData,
  helped: (id: string) => number | undefined,
): CheckedItem[] {
  const out: CheckedItem[] = [];
  const add = (
    id: string,
    parts: KeyItem[],
    max: number,
    points: number,
    asked: boolean,
    canClaim: boolean,
  ) => {
    const filled = parts.filter((p) => isStarted(arch, p.id));
    const own = arch.s[id];
    const decided = own !== undefined;
    const got = decided ? Math.min(own, max) : points;
    let status: ItemStatus = got === max ? "correct" : got > 0 ? "partial" : "wrong";
    if (filled.length === 0) status = "empty";
    else if (asked && !decided) status = "unclear";
    const many = parts.length > 1;
    const text = (pick: (p: KeyItem) => string) =>
      parts.map((p) => (many ? `${p.id} ${pick(p) || "–"}` : pick(p))).join(many ? ", " : "");
    out.push({
      id,
      page: 0,
      topic: parts[0].o,
      max,
      points: status === "empty" || status === "unclear" ? 0 : got,
      status,
      estimate: false,
      helped: helped(id),
      task: "",
      answer:
        filled.length === 0 || parts[0].t === "rys" ? "" : text((p) => shown(p, arch.a[p.id]?.trim() || (arch.w?.[p.id] ? "psaní bez přepisu" : ""))),
      correct: text((p) => shown(p, p.a)),
      why: "",
      self: canClaim && filled.length > 0,
      drawn: parts[0].t === "rys",
    });
  };

  const done = new Set<string>();
  for (const item of key.u) {
    const top = topOf(item.id);
    const scale = key.s[top];
    if (scale) {
      if (done.has(top)) continue;
      done.add(top);
      const parts = key.u.filter((k) => topOf(k.id) === top);
      const marks = parts.map((p) => judge(subject, p, arch));
      const right = marks.filter((v) => v === "yes").length;
      add(top, parts, scale[scale.length - 1], scale[right] ?? 0, marks.includes("ask"), !parts.every(isChoice));
      continue;
    }
    const given = arch.a[item.id] ?? "";
    const max = item.m ?? 1;
    if (item.t === "slova" && given.trim()) {
      add(item.id, [item], max, Math.max(0, max - wordMistakes(item.a, given)), false, true);
      continue;
    }
    const verdict = judge(subject, item, arch);
    add(item.id, [item], max, verdict === "yes" ? max : 0, verdict === "ask", !isChoice(item) && verdict !== "yes");
  }
  return out;
}

export function archResult(items: CheckedItem[], helped: Rect[]): TestResult {
  return {
    checkedAt: new Date().toISOString(),
    summary: "",
    items,
    helped,
    arch: true,
  };
}

/** Úloha stejného druhu z jiného testu, nejlíp i na podobném místě v testu. */
export async function findSimilar(
  subject: Subject,
  testId: string,
  item: KeyItem,
  skip: (testId: string) => boolean,
): Promise<{ testId: string; top: string } | null> {
  const kinds = await load<Record<Subject, Record<string, Array<[string, string]>>>>("druhy");
  const all = (kinds[subject][`${item.d}${item.t}`] ?? []).filter(([t]) => t !== testId);
  const fresh = all.filter(([t]) => !skip(t));
  const pool = fresh.length ? fresh : all;
  if (pool.length === 0) return null;
  const n = Number(topOf(item.id));
  const near = pool.filter(([, top]) => Math.abs(Number(top) - n) <= 2);
  const from = near.length ? near : pool;
  const [t, top] = from[Math.floor(Math.random() * from.length)];
  return { testId: t, top };
}
