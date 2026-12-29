import { readJson, writeJson } from "./store";

/** Na co se čeká; každé trvá jinak dlouho. */
export type Wait = "rada" | "kontrola" | "prepis";

const KEY = "uceni_eta_v1";
/** Naměřeno na bezplatném OpenRouteru, v sekundách. */
const FIRST: Record<Wait, number> = { rada: 30, kontrola: 180, prepis: 25 };

const load = () => readJson<Partial<Record<Wait, number[]>>>(KEY, {});

/** Odhad v sekundách z posledních čekání v tomhle zařízení. */
export function expected(kind: Wait): number {
  const times = load()[kind] ?? [];
  return times.length ? times.reduce((a, b) => a + b, 0) / times.length : FIRST[kind];
}

export function noteTime(kind: Wait, startedAt: number) {
  const all = load();
  const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
  writeJson(KEY, { ...all, [kind]: [...(all[kind] ?? []), seconds].slice(-5) });
}
