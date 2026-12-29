import { PAGE_W, type LoadedDoc, type Rect } from "./pdf";

/** Úloha na stránce a hotové rady k ní; vyrábí `scripts/hints/build.py`. */
export interface TaskHint {
  /** „6“ nebo „6.1“; prázdné je společný text k více úlohám. */
  id: string;
  p: number;
  y: number;
  h: string[];
  /** Strana a místo čísla úlohy, když nad ním je ještě výchozí text. */
  n?: [number, number];
}

export interface FoundHint {
  id: string;
  hints: string[];
}

export async function loadHints(testId: string, signal: AbortSignal): Promise<TaskHint[]> {
  const res = await fetch(`${import.meta.env.BASE_URL}rady/${testId}.json`, { signal });
  if (!res.ok) throw new Error("Rady se nepodařilo načíst.");
  return res.json();
}

const group = (id: string) => id.split(".")[0];

/** Kde úloha začíná v souřadnicích dokumentu. */
export function taskTop(t: TaskHint, doc: LoadedDoc): number {
  // Úvodní strana je rozdělená na díly, úlohy na ní ale nejsou.
  const box = doc.pages.find((b) => b.index === t.p);
  return box ? box.y + (t.y - 5 - box.srcY) * box.unit : Infinity;
}

/** Kde je číslo úlohy; tam patří tlačítko pro záznamový arch. */
export const numberTop = (t: TaskHint, doc: LoadedDoc) =>
  taskTop(t.n ? { ...t, p: t.n[0], y: t.n[1] } : t, doc);

/** Celá úloha na stránce, u podúlohy jen její část. Bez `intro` začíná až číslem úlohy. */
export function taskRect(tasks: TaskHint[], doc: LoadedDoc, id: string, intro = true): Rect | null {
  const i = tasks.findIndex((t) => t.id === id);
  if (i < 0) return null;
  const { n } = tasks[i];
  if (!intro && n) {
    const from = { ...tasks[i], p: n[0], y: n[1], n: undefined };
    return taskRect(tasks.map((t, k) => (k === i ? from : t)), doc, id);
  }
  const y = taskTop(tasks[i], doc);
  const next = tasks.slice(i + 1).find((t) => id.includes(".") || group(t.id) !== group(id));
  const page = doc.pages.find((b) => b.index === tasks[i].p);
  if (!page) return null;
  const end = next && next.p === tasks[i].p ? taskTop(next, doc) : page.y + page.h - 60;
  return { x: 60, y, w: PAGE_W - 120, h: Math.max(80, end - y - 6) };
}

/** Rady k úloze podle čísla; u celé úlohy i rady jejích podúloh, každá jednou. */
export function hintsFor(tasks: TaskHint[], id: string): string[] {
  const own = tasks.find((t) => t.id === id)?.h ?? [];
  const parts = tasks.filter((t) => t.id.startsWith(`${id}.`)).flatMap((t) => t.h);
  const head = tasks.find((t) => t.id === group(id))?.h ?? [];
  const list = own.length ? own : parts.length ? parts : head;
  return [...new Set(list)];
}

/** Které úlohy jsou v označené části. První je ta, které je tam nejvíc. */
export function findHints(tasks: TaskHint[], doc: LoadedDoc, rect: Rect): FoundHint[] {
  const top = (t: TaskHint) => taskTop(t, doc);
  const hit = tasks
    .map((task, i) => {
      const y = top(task);
      const end = i + 1 < tasks.length ? top(tasks[i + 1]) : doc.height;
      const shared = Math.min(end, rect.y + rect.h) - Math.max(y, rect.y);
      return { task, shared, part: shared / Math.min(end - y, rect.h) };
    })
    .filter((r) => r.shared > 0 && r.part > 0.3);

  let found = hit.filter((r) => r.task.h.length > 0);
  if (found.length === 0) {
    // Označené je jen společné zadání; poradí se k jeho podúlohám.
    const heads = hit.filter((r) => r.task.id).map((r) => group(r.task.id));
    found = tasks
      .filter((t) => t.h.length > 0 && heads.includes(group(t.id)))
      .map((task) => ({ task, shared: 0, part: 0 }));
  }

  // Stejná rada ke všem podúlohám se ukáže jednou, u celé úlohy.
  const merged = new Map<string, FoundHint & { shared: number }>();
  for (const { task, shared } of found) {
    const key = group(task.id) + task.h[0];
    const same = merged.get(key);
    if (same) {
      same.id = group(task.id);
      same.shared += shared;
    } else merged.set(key, { id: task.id, hints: task.h, shared });
  }
  const list = [...merged.values()];
  const best = Math.max(...list.map((f) => f.shared));
  const first = list.findIndex((f) => f.shared === best);
  // Pořadí jako na papíře, jen začíná u nejvíc označené úlohy, pokud jich je hodně.
  return list.length > 4 ? list.slice(Math.min(first, list.length - 4)).slice(0, 4) : list;
}
