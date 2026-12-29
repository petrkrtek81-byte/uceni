import type { Subject } from "../types";
import type { CermatTest } from "./catalog";
import type { Part } from "./aiCore";
import { generate, parseJsonReply } from "./gemini";
import type { InkStroke } from "./ink";
import { DEFAULT_MODEL } from "./settings";
import { capturePage, docBase64, type LoadedDoc, type Rect } from "./pdf";

export type ItemStatus = "correct" | "partial" | "wrong" | "empty" | "unclear";

export interface CheckedItem {
  id: string;
  page: number;
  topic: string;
  max: number;
  points: number;
  status: ItemStatus;
  /** Body jsou odhad (rýsování, hůř čitelný postup). */
  estimate: boolean;
  /** Pořadí rady (od 1) v `TestResult.helped`; taková úloha se nepočítá do bodů. */
  helped?: number;
  task: string;
  answer: string;
  correct: string;
  why: string;
}

export interface TestResult {
  checkedAt: string;
  summary: string;
  items: CheckedItem[];
  /** Místa, ke kterým AI radila v době kontroly. */
  helped?: Rect[];
}

/** Každý test JPZ v katalogu má na úvodní straně maximum 50 bodů. */
export const TEST_MAX = 50;

const TOPICS: Record<Subject, string[]> = {
  matematika: [
    "Čísla a zlomky",
    "Výrazy a mnohočleny",
    "Rovnice a soustavy",
    "Slovní úlohy",
    "Poměr a procenta",
    "Úhly a rovinné útvary",
    "Obvody a obsahy",
    "Tělesa",
    "Rýsování",
    "Grafy a tabulky",
    "Řady a logika",
  ],
  cestina: [
    "Pravopis",
    "Tvary slov a slovní druhy",
    "Větné členy a souvětí",
    "Význam a tvoření slov",
    "Porozumění textu",
    "Řazení a stavba textu",
    "Literatura a sloh",
  ],
};

/**
 * Na bodování jen plnohodnotné modely: „lite“ si v testech přidával body.
 * První je ten, na kterém je bodování ověřené.
 */
const CHECK_MODELS = [
  "gemini-3.6-flash",
  DEFAULT_MODEL,
  "gemini-3.7-flash",
  "gemini-3.5-flash",
  "gemini-pro-latest",
];

const text = { type: "STRING" };
const whole = { type: "INTEGER" };
const flag = { type: "BOOLEAN" };
const object = (properties: Record<string, object>, optional: string[] = []) => ({
  type: "OBJECT",
  properties,
  propertyOrdering: Object.keys(properties),
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
});
const list = (items: object) => ({ type: "ARRAY", items });

const checkSchema = (subject: Subject) =>
  object({
    ulohy: list(
      object({
        id: text,
        strana: whole,
        tema: { type: "STRING", enum: TOPICS[subject] },
        zadani: text,
        odpoved: text,
        spravne: text,
        stav: { type: "STRING", enum: ["zodpovezeno", "prazdne", "nejde_posoudit"] },
        max: whole,
        body: whole,
        odhad: flag,
        rada: whole,
        proc: text,
      }),
    ),
    shrnuti: text,
  });

const CHECK_SYSTEM = `Jsi pečlivý a laskavý opravovatel testů CERMAT (jednotná přijímací zkouška). Mluvíš česky a tykáš. Nevíš, jestli píšeš klukovi nebo holce, proto se vyhni tvarům, které prozrazují rod (ne „zapomněl jsi“, ale „chybí tu“).
Dostaneš všechny strany testu jako obrázky a případně oficiální klíč správných řešení.

Jak poznat odpověď:
- Všechno, co napsal žák, je PURPUROVOU barvou. Nic jiného žák nenapsal. Černý a barevný tisk je zadání.
- Žák píše přímo do testu, protože záznamový arch nemá. Odpověď může být výsledek u úlohy, zakroužkované, podtržené nebo zaškrtnuté písmeno, křížek v tabulce ANO/NE i slovo napsané na okraj.
- Odpověď si nikdy nedomýšlej. Přepiš jen to, co opravdu vidíš. Když u úlohy nic purpurového není, je „prazdne“, i kdyby byla lehká.
- Přeškrtnuté neplatí, platí poslední nepřeškrtnutá odpověď.
- Když je něco napsané, ale nejde přečíst nebo poctivě posoudit, dej „nejde_posoudit“.

Jak bodovat:
- Vypiš VŠECHNY úlohy testu v pořadí, i prázdné. Jeden záznam = nejmenší část, která má v klíči vlastní body (např. 1.1, 1.2, 5). Část, která se boduje dohromady (např. „4 podúlohy 2 b., 3 podúlohy 1 b.“ nebo přiřazování), je JEDEN záznam s číslem celé úlohy.
- Součet „max“ přes všechny záznamy musí dát přesně 50.
- Řiď se klíčem včetně pravidel pro částečné body. Když klíč chce i postup a žák napsal jen výsledek, dej body podle klíče a v „proc“ řekni, že chybí postup.
- Uznej i jiný správný zápis téhož (0,5 a 1/2, jiné pořadí slov).
- U rýsování porovnej náčrt s klíčem přibližně a nastav „odhad“ na true. Stejně tak u postupu, který se špatně čte.
- „rada“: v testu mohou být MODRÉ rámečky s nápisem RADA a číslem. Označují místa, kde si žák nechal poradit. Když rámeček zakrývá zadání, možnosti nebo odpověď téhle úlohy (nebo její podúlohy či výchozí text, který patří jen k ní), dej číslo rámečku. Jinak dej 0. Těsně sousedící úloha, které se rámeček jen dotýká okrajem, má 0. Rámeček sám není odpověď a body kvůli němu neměň.
- Před zápisem bodů si odpověď žáka a klíč ještě jednou porovnej.

Co psát do polí:
- „strana“: číslo strany, kde úloha je. „zadani“: krátce, o co v úloze jde, včetně důležitých čísel nebo slov, aby šla podle toho vymyslet podobná.
- „odpoved“: co žák napsal; co nejpřesněji. „spravne“: správná odpověď. U prázdné úlohy nech „zadani“, „odpoved“, „spravne“ i „proc“ prázdné.
- „proc“: jen když žák ztratil body. Dvě až čtyři krátké věty jako pro mámu, která školu viděla naposledy před třiceti lety: v čem přesně je chyba, proč to tak nejde a jak to má být. Žádné kárání a žádný žargon: když se odbornému slovu nevyhneš (průměr, odvěsna, přísudek), hned ho vysvětli obyčejnými slovy. U správných a prázdných úloh nech prázdné.
- „shrnuti“: dvě laskavé věty o tom, co jde dobře a na co se zaměřit jako první. Neuváděj v něm počty bodů.
- Matematiku piš v LaTeXu mezi $...$; zpětná lomítka v JSONu zdvojuj.`;

interface RawItem {
  id: string;
  strana: number;
  tema: string;
  zadani: string;
  odpoved: string;
  spravne: string;
  stav: "zodpovezeno" | "prazdne" | "nejde_posoudit";
  max: number;
  body: number;
  odhad: boolean;
  rada: number;
  proc: string;
}

/** AI občas zapomene dát krátký vzorec mezi dolary; bez nich by se ukázal kód. */
function withMath(s: string): string {
  if (!s || s.includes("$") || !/\\[a-z]/i.test(s)) return s;
  const words = s.replace(/\\(?:text\{[^{}]*\}|[a-z]+)/gi, " ");
  if (!/\p{L}{3,}/u.test(words)) return `$${s}$`;
  return s.replace(/-?\\[a-z]+(?:\{[^{}]*\})*/gi, (m) => `$${m}$`);
}

/** Body a stav dopočítá aplikace, aby si odpověď AI nemohla protiřečit. */
function normalize(raw: RawItem, marks: number): CheckedItem {
  const max = Math.max(0, Math.round(raw.max) || 0);
  const answered = raw.stav === "zodpovezeno";
  const points = answered ? Math.min(max, Math.max(0, Math.round(raw.body) || 0)) : 0;
  let status: ItemStatus = "wrong";
  if (raw.stav === "prazdne") status = "empty";
  else if (!answered) status = "unclear";
  else if (points === max) status = "correct";
  else if (points > 0) status = "partial";
  return {
    id: raw.id
      .replace(/^úloha\s*/i, "")
      .replace(/\.$/, "")
      .trim(),
    page: raw.strana,
    topic: raw.tema,
    max,
    points,
    status,
    estimate: Boolean(raw.odhad) && answered,
    helped: raw.rada >= 1 && raw.rada <= marks ? raw.rada : undefined,
    task: raw.zadani,
    answer: withMath(raw.odpoved),
    correct: withMath(raw.spravne),
    why: raw.proc,
  };
}

export async function checkTest(input: {
  test: CermatTest;
  title: string;
  doc: LoadedDoc;
  strokes: InkStroke[];
  helped: Rect[];
  signal: AbortSignal;
  onProgress: (checked: number) => void;
}): Promise<TestResult> {
  const { test, doc, strokes, helped, signal } = input;
  const parts: Part[] = [{ text: `Test: ${input.title}. Následují jeho strany.` }];
  // První strana jsou jen pokyny, úlohy začínají na druhé.
  for (let n = 2; n <= doc.pdf.numPages; n++) {
    const data = await capturePage(doc, n, strokes, helped);
    signal.throwIfAborted();
    if (data)
      parts.push({ text: `Strana ${n}:` }, { inline_data: { mime_type: "image/jpeg", data } });
  }
  if (test.klic) {
    parts.push(
      { text: "Oficiální klíč správných řešení a bodování:" },
      { inline_data: { mime_type: "application/pdf", data: await docBase64(test.klic, signal) } },
    );
  } else {
    parts.push({ text: "Klíč není k dispozici. Úlohy si pečlivě vyřeš, body ber jako odhad." });
  }
  parts.push({ text: "Zkontroluj celý test podle pravidel." });

  const reply = await generate(
    [{ role: "user", parts }],
    (t) => input.onProgress(t.match(/"id"\s*:/g)?.length ?? 0),
    signal,
    {
      system: CHECK_SYSTEM,
      schema: checkSchema(test.subject),
      maxTokens: 60000,
      quick: true,
      models: CHECK_MODELS,
    },
  );
  const raw = parseJsonReply<{ ulohy: RawItem[]; shrnuti: string }>(reply.text, checkSchema(test.subject));
  const seen = new Set<string>();
  const items = raw.ulohy
    .map((it) => normalize(it, helped.length))
    .filter((it) => {
      if (!it.id || it.max === 0 || seen.has(it.id)) return false;
      seen.add(it.id);
      return true;
    });
  return { checkedAt: new Date().toISOString(), summary: raw.shrnuti, items, helped };
}

/** Úlohy s radou od AI se do bodů nepočítají. */
export const sumPoints = (items: CheckedItem[]) =>
  items.reduce((n, it) => n + (it.helped ? 0 : it.points), 0);
export const sumMax = (items: CheckedItem[]) => items.reduce((n, it) => n + it.max, 0);

export interface TopicScore {
  topic: string;
  points: number;
  max: number;
}

export type MarkState = "open" | "good" | "bad";

/** Barva místa s radou: po kontrole žlutá (dobře), nebo červená (špatně). */
export function markState(rect: Rect, result: TestResult | null): MarkState {
  const n = (result?.helped ?? []).findIndex(
    (r) => r.x === rect.x && r.y === rect.y && r.w === rect.w && r.h === rect.h,
  );
  const items = result?.items.filter((it) => it.helped === n + 1 && isJudged(it)) ?? [];
  if (n < 0 || items.length === 0) return "open";
  return items.every((it) => it.status === "correct") ? "good" : "bad";
}

export const isJudged = (it: CheckedItem) => it.status !== "empty" && it.status !== "unclear";

/** Silná a slabá místa jen z toho, co je vyplněné bez rady a šlo posoudit. */
export function topicScores(items: CheckedItem[]): { strong: TopicScore[]; weak: TopicScore[] } {
  const map = new Map<string, TopicScore>();
  for (const it of items) {
    if (!isJudged(it) || it.helped) continue;
    const t = map.get(it.topic) ?? { topic: it.topic, points: 0, max: 0 };
    t.points += it.points;
    t.max += it.max;
    map.set(it.topic, t);
  }
  const all = [...map.values()].sort((a, b) => b.points / b.max - a.points / a.max);
  const good = (t: TopicScore) => t.points / t.max >= 0.7;
  return { strong: all.filter(good), weak: all.filter((t) => !good(t)).reverse() };
}

// --------------------------------------------------------- podobná úloha

/** Zjednodušený náčrt. Kreslí ho aplikace, z AI nejde do stránky žádné SVG. */
export interface Sketch {
  body: Array<{ x: number; y: number; popis: string }>;
  cary: Array<{ z: number; do: number; popis: string; carkovane: boolean }>;
  uhly: Array<{ vrchol: number; od: number; do: number; popis: string }>;
  kruznice: Array<{ stred: number; polomer: number; popis: string }>;
}

export interface Practice {
  zadani: string;
  nacrt?: Sketch | null;
  postup: string;
  moznosti: string[];
  spravna: string;
}

const PRACTICE_SCHEMA = object(
  {
    zadani: text,
    nacrt: {
      ...object({
        body: list(object({ x: { type: "NUMBER" }, y: { type: "NUMBER" }, popis: text })),
        cary: list(object({ z: whole, do: whole, popis: text, carkovane: flag })),
        uhly: list(object({ vrchol: whole, od: whole, do: whole, popis: text })),
        kruznice: list(object({ stred: whole, polomer: { type: "NUMBER" }, popis: text })),
      }),
      nullable: true,
    },
    postup: text,
    moznosti: list(text),
    spravna: text,
  },
  ["nacrt"],
);

const PRACTICE_SYSTEM = `Vymýšlíš cvičné úlohy k testům CERMAT pro 9. třídu. Mluvíš česky a tykáš, bez tvarů prozrazujících rod (ne „spočítal jsi“).
- Vymysli JEDNU novou úlohu na stejný princip a stejně těžkou jako předloha, ale s jinými čísly, slovy a situací. Musí jít vyřešit jen z tvého zadání: nic neodkazuj na původní test, potřebný text napiš celý.
- Úloha má jednu jasnou otázku a jednu krátkou správnou odpověď. Čísla zvol tak, aby vycházela hezky.
- „postup“: nejdřív si úlohu vyřeš a zapiš řešení polopatě, jako pro mámu, ve 2 až 4 krátkých krocích číslovaných 1. 2. 3., každý na novém řádku. Výsledek si přepočítej. Až podle postupu vyplň „spravna“.
- „moznosti“: když je předloha s výběrem A–D nebo ANO/NE, dej 2 až 5 možností bez písmen na začátku a do „spravna“ opiš přesně znění té správné. Jinak nech pole prázdné.
- Rýsovací úlohu převeď na otázku, na kterou jde odpovědět slovem nebo číslem.
- „nacrt“: jen když bez obrázku není jasné, o co jde (geometrie, tělesa). Stačí jednoduché schéma, nemusí být přesné. „body“ mají souřadnice 0–100 (y roste dolů) a krátký popis vrcholu nebo prázdný text. „cary“, „uhly“ a „kruznice“ na body odkazují pořadím od nuly. K čarám napiš délky, k úhlům velikosti, výšku nakresli čárkovaně. Popisy nejvýš 8 znaků, obyčejný text bez LaTeXu, a nikdy neprozrazuj hledanou hodnotu (napiš „?“).
- Matematiku v ostatních polích piš v LaTeXu mezi $...$; zpětná lomítka v JSONu zdvojuj.`;

export async function makePractice(
  item: CheckedItem,
  subject: Subject,
  image: string | null,
  previous: string[],
  signal: AbortSignal,
): Promise<Practice> {
  const parts: Part[] = [];
  if (image) parts.push({ inline_data: { mime_type: "image/jpeg", data: image } });
  parts.push({
    text: [
      `Předmět: ${subject === "cestina" ? "Český jazyk" : "Matematika"}. Téma: ${item.topic}.`,
      `Předloha je úloha ${item.id}${image ? " na přiložené straně testu" : ""}: ${item.task}`,
      `Správná odpověď předlohy: ${item.correct}`,
      item.why && `Na čem žák pohořel (nová úloha má procvičit právě tohle): ${item.why}`,
      previous.length > 0 && `Tyhle úlohy už dostal, vymysli jinou:\n${previous.join("\n---\n")}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
  const reply = await generate([{ role: "user", parts }], () => {}, signal, {
    system: PRACTICE_SYSTEM,
    schema: PRACTICE_SCHEMA,
    maxTokens: 24000,
    quick: true,
  });
  const task = parseJsonReply<Practice>(reply.text, PRACTICE_SCHEMA);
  // Bez správné odpovědi mezi možnostmi by úloha nešla vyřešit; pak se odpověď píše.
  if (!task.moznosti.includes(task.spravna)) task.moznosti = [];
  return task;
}

export interface Verdict {
  ok: boolean;
  text: string;
}

const VERDICT_SCHEMA = object({ vysvetleni: text, spravne: flag });

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[$\s{}\\.]/g, "")
    .replace(/−/g, "-");

/** Výběr a doslovná shoda se vyhodnotí hned, ostatní odpovědi posoudí AI. */
export async function checkPractice(
  task: Practice,
  answer: string,
  signal: AbortSignal,
): Promise<Verdict> {
  if (task.moznosti.length > 0) return { ok: answer === task.spravna, text: "" };
  if (plain(answer) === plain(task.spravna)) return { ok: true, text: "" };
  const reply = await generate(
    [
      {
        role: "user",
        parts: [
          {
            text: `Úloha:\n${task.zadani}\n\nSprávná odpověď: ${task.spravna}\nPostup: ${task.postup}\n\nOdpověď žáka: ${answer}`,
          },
        ],
      },
    ],
    () => {},
    signal,
    {
      system: `Posuzuješ odpověď žáka na cvičnou úlohu. Mluvíš česky a tykáš, bez tvarů prozrazujících rod (ne „spočítal jsi“). Uznej i jiný zápis téže odpovědi, chybějící jednotku nebo drobný překlep, který nemění význam. „vysvetleni“: u správné odpovědi jedna věta proč to platí, u špatné dvě až tři krátké věty jako pro mámu, v čem je chyba. Matematiku piš v LaTeXu mezi $...$; zpětná lomítka v JSONu zdvojuj.`,
      schema: VERDICT_SCHEMA,
      quick: true,
    },
  );
  const v = parseJsonReply<{ vysvetleni: string; spravne: boolean }>(reply.text, VERDICT_SCHEMA);
  return { ok: v.spravne, text: v.vysvetleni };
}
