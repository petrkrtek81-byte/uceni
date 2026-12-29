import { isChoice, needsCopy, optionsOf, topOf, type ArchData, type KeyItem } from "./arch";
import { drawStrokes, type InkStroke } from "./ink";
import { renderRegion, type LoadedDoc, type Rect } from "./pdf";

/** Pod tímhle jménem se ukládá psaní v archu; `--arch` už patří odpovědím. */
export const archInkId = (testId: string) => `${testId}--archpsani`;

/** Políčko úlohy v souřadnicích dokumentu. */
export function fieldRect(item: KeyItem, doc: LoadedDoc): Rect {
  const [page, x0, y0, x1, y1] = item.r;
  const box = doc.pages.find((b) => b.index === page) ?? doc.pages[0];
  return {
    x: box.x + (x0 - box.srcX) * box.unit,
    y: box.y + (y0 - box.srcY) * box.unit,
    w: (x1 - x0) * box.unit,
    h: (y1 - y0) * box.unit,
  };
}

/** Čtverečky v řadě křížků. */
export function boxesOf(item: KeyItem, row: Rect): Array<{ value: string; rect: Rect }> {
  const options = optionsOf(item);
  const step = (row.w - row.h) / (options.length - 1);
  return options.map(([value], i) => ({
    value,
    rect: { x: row.x + i * step, y: row.y, w: row.h, h: row.h },
  }));
}

/** Čtvereček pod prstem nebo tužkou; kolem je rezerva, ať se dobře trefuje. */
export function boxAt(item: KeyItem, row: Rect, x: number, y: number) {
  if (y < row.y - row.h * 0.3 || y > row.y + row.h * 1.3) return null;
  const boxes = boxesOf(item, row);
  const reach = (boxes[1].rect.x - boxes[0].rect.x) / 2;
  return boxes.find(({ rect }) => Math.abs(x - rect.x - rect.w / 2) <= reach)?.value ?? null;
}

/** Všechna políčka archu podle úlohy. */
export type Fields = Map<string, { item: KeyItem; rect: Rect }>;
export const fieldsOf = (items: KeyItem[], doc: LoadedDoc): Fields =>
  new Map(items.map((item) => [item.id, { item, rect: fieldRect(item, doc) }]));

/** O kolik smí psaní přesahovat z políčka ven. */
const SPILL = 22;

/** Úloha, ke které místo patří: křížek podle čtverečku, psaní podle nejbližšího políčka. */
function ownerAt(fields: Fields, x: number, y: number): string | null {
  let best: string | null = null;
  let least = SPILL;
  for (const [id, { item, rect }] of fields) {
    if (isChoice(item)) {
      if (boxAt(item, rect, x, y)) return id;
      continue;
    }
    const dx = Math.max(rect.x - x, x - rect.x - rect.w, 0);
    const dy = Math.max(rect.y - y, y - rect.y - rect.h, 0);
    const away = Math.hypot(dx, dy);
    if (away < least) {
      best = id;
      least = away;
    }
  }
  return best;
}

function centre(s: InkStroke): [number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.pts.length; i += 3) {
    x0 = Math.min(x0, s.pts[i]);
    x1 = Math.max(x1, s.pts[i]);
    y0 = Math.min(y0, s.pts[i + 1]);
    y1 = Math.max(y1, s.pts[i + 1]);
  }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

function lengthOf(s: InkStroke): number {
  let sum = 0;
  for (let i = 3; i < s.pts.length; i += 3) {
    sum += Math.hypot(s.pts[i] - s.pts[i - 3], s.pts[i + 1] - s.pts[i - 2]);
  }
  return sum;
}

/** Tahy, které patří do políčka. */
export const strokesOf = (id: string, fields: Fields, strokes: InkStroke[]): InkStroke[] =>
  strokes.filter((s) => ownerAt(fields, ...centre(s)) === id);

/**
 * Který čtvereček platí. Jako na papíře: začerněný čtvereček je zrušený
 * a platí křížek v jiném; když je jich víc, bere se poslední.
 */
function crossed(item: KeyItem, row: Rect, own: InkStroke[]): string {
  const sums = new Map<string, number>();
  for (const s of own) {
    const [x, y] = centre(s);
    const value = boxAt(item, row, x, y);
    if (!value) continue;
    const before = sums.get(value) ?? 0;
    sums.delete(value); // pořadí podle posledního tahu
    sums.set(value, before + lengthOf(s));
  }
  const all = [...sums.entries()];
  const valid = all.filter(([, len]) => len < row.h * 7);
  return (valid.length ? valid : all.length === 1 ? all : []).at(-1)?.[0] ?? "";
}

const stamp = (own: InkStroke[]) =>
  own.length ? `${own.length}-${own[own.length - 1].id.slice(0, 8)}` : "";

/** Promítne psaní do odpovědí. Vrací i políčko, kam se psalo naposled. */
export function readInk(
  fields: Fields,
  strokes: InkStroke[],
  arch: ArchData,
): { arch: ArchData; touched: KeyItem | null } {
  const next: ArchData = { a: { ...arch.a }, s: { ...arch.s }, w: { ...arch.w }, i: { ...arch.i } };
  let touched: KeyItem | null = null;
  const byField = new Map<string, InkStroke[]>();
  for (const s of strokes) {
    const id = ownerAt(fields, ...centre(s));
    if (id) byField.set(id, [...(byField.get(id) ?? []), s]);
  }
  for (const { item, rect } of fields.values()) {
    const own = byField.get(item.id) ?? [];
    const mark = stamp(own);
    if (mark === (arch.w?.[item.id] ?? "")) continue;
    touched ??= item;
    delete next.s[item.id];
    delete next.s[topOf(item.id)];
    if (mark) next.w![item.id] = mark;
    else delete next.w![item.id];
    if (isChoice(item)) next.a[item.id] = crossed(item, rect, own);
    else if (item.t === "rys") next.a[item.id] = mark ? "narýsováno" : "";
    else if (!mark && next.i![item.id]) {
      // Smazané psaní bere s sebou i svůj přepis.
      delete next.i![item.id];
      next.a[item.id] = "";
    }
    if (!next.a[item.id]) delete next.a[item.id];
  }
  return { arch: next, touched };
}

/** Psaní z políčka oříznuté na to, co je opravdu napsané. */
export async function cropInk(
  doc: LoadedDoc,
  field: Rect,
  own: InkStroke[],
  color?: string,
  whole = false,
): Promise<HTMLCanvasElement> {
  let rect = field;
  if (!whole && own.length) {
    const xs = own.flatMap((s) => s.pts.filter((_, i) => i % 3 === 0));
    const ys = own.flatMap((s) => s.pts.filter((_, i) => i % 3 === 1));
    const pad = 14;
    const x = Math.min(...xs) - pad;
    const y = Math.min(...ys) - pad;
    rect = { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
  }
  const ppu = Math.min(2, 1100 / rect.w);
  const canvas = await renderRegion(doc, rect, ppu, "white").promise;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(ppu, 0, 0, ppu, -rect.x * ppu, -rect.y * ppu);
  drawStrokes(ctx, own, "white", rect, true, color);
  return canvas;
}

export interface Handwriting {
  item: KeyItem;
  field: Rect;
  own: InkStroke[];
}

export function pendingCopies(
  fields: Fields,
  strokes: InkStroke[],
  arch: ArchData,
): Handwriting[] {
  return [...fields.values()].flatMap(({ item, rect }) =>
    needsCopy(arch, item) ? [{ item, field: rect, own: strokesOf(item.id, fields, strokes) }] : [],
  );
}
