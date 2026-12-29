import type { User } from "@supabase/supabase-js";
import { idbClear, idbGet, idbKeys, idbSet } from "./idb";
import { EMPTY_ARCH, type ArchData } from "./arch";
import type { TestResult } from "./check";
import type { InkStroke } from "./ink";
import type { Rect } from "./pdf";
import { createStore, readJson, writeJson } from "./store";
import { dropAccountKeys, loadAccountKeys } from "./account";
import { supabase } from "./supabase";

/**
 * Lokální data jsou vždy první. Supabase je synchronizace navíc: když není
 * nastavená, chybí tabulky nebo není internet, aplikace běží dál beze změny.
 * Každý účet má vlastní lokální jmenný prostor, nepřihlášený používá "guest".
 */
interface DoneRecord {
  done: boolean;
  updated_at: string;
  /** Změna ještě neodešla do Supabase. */
  dirty?: boolean;
}
type DoneMap = Record<string, DoneRecord>;

interface InkRecord {
  strokes: InkStroke[];
  updated_at: string;
  dirty?: boolean;
}

export type SyncState = "local" | "syncing" | "synced" | "error";

const UID_KEY = "uceni_uid";
const LAST_KEY = "uceni_last_test";
const doneKey = (ns: string) => `uceni_done_v1:${ns}`;
const inkKey = (ns: string, docId: string) => `${ns}/${docId}`;

let ns = readJson<string>(UID_KEY, "guest");

export const userStore = createStore<User | null>(null);
export const syncStore = createStore<SyncState>("local");
export const namespaceStore = createStore(ns);
const doneStore = createStore<DoneMap>(readJson<DoneMap>(doneKey(ns), {}));

const ENTRY_KEY = "uceni_entry";
const guestStore = createStore(readJson<string>(ENTRY_KEY, "") === "guest");
/** Volba „bez přihlášení“ platí v zařízení, dokud se někdo nepřihlásí a neodhlásí. */
export const entryStore = {
  use: () => {
    const guest = guestStore.use();
    return namespaceStore.use() !== "guest" || guest;
  },
  enterAsGuest() {
    writeJson(ENTRY_KEY, "guest");
    guestStore.set(true);
  },
  reset() {
    writeJson(ENTRY_KEY, "");
    guestStore.set(false);
  },
};

export const useDoneMap = doneStore.use;
export const isDone = (map: DoneMap, id: string) => map[id]?.done === true;

export const getDoneIds = () =>
  new Set(Object.keys(doneStore.get()).filter((id) => isDone(doneStore.get(), id)));

const newer = (a?: { updated_at: string }, b?: { updated_at: string }) =>
  Date.parse(a?.updated_at ?? "") > (Date.parse(b?.updated_at ?? "") || 0);

function saveDone(next: DoneMap) {
  doneStore.set(next);
  writeJson(doneKey(ns), next);
}

export function setDone(testId: string, done: boolean) {
  saveDone({
    ...doneStore.get(),
    [testId]: { done, updated_at: new Date().toISOString(), dirty: true },
  });
  void syncDone();
}

// ------------------------------------------- výsledky kontroly a rady od AI

interface RowRecord<T> {
  value: T;
  updated_at: string;
  dirty?: boolean;
}

/**
 * Data k testu uložená ve stejné tabulce jako kresby, jako řádek s příponou
 * a jednoprvkovým polem. Nepotřebují tak žádnou další migraci.
 */
function rowStore<T>(suffix: string, prefix: string, valid: (v: unknown) => boolean) {
  type RowMap = Record<string, RowRecord<T>>;
  const key = (space: string) => `${prefix}:${space}`;
  const read = (space: string) => readJson<RowMap>(key(space), {});
  const store = createStore<RowMap>(read(ns));

  const save = (next: RowMap): boolean => {
    store.set(next);
    return writeJson(key(ns), next);
  };

  return {
    store,
    /** Vrací false, když v zařízení není místo; hodnota pak drží jen do zavření. */
    put(testId: string, value: T): boolean {
      const ok = save({
        ...store.get(),
        [testId]: { value, updated_at: new Date().toISOString(), dirty: true },
      });
      void syncDone();
      return ok;
    },
    reset: () => save({}),
    /** První přihlášení na zařízení přenese, co vzniklo bez účtu. */
    enter(space: string) {
      const own = read(space);
      if (space !== "guest") {
        for (const [id, rec] of Object.entries(read("guest"))) {
          if (!own[id]) own[id] = { ...rec, dirty: true };
        }
      }
      save(own);
    },
    async sync(user: User) {
      const { data, error } = await supabase
        .from("test_annotations")
        .select("doc_id, strokes, updated_at")
        .eq("user_id", user.id)
        .like("doc_id", `%${suffix}`);
      if (error) throw error;
      if (ns !== user.id) return;
      const merged: RowMap = { ...store.get() };
      for (const row of data) {
        const id = (row.doc_id as string).slice(0, -suffix.length);
        const value = (row.strokes as T[])[0];
        if (!valid(value)) continue;
        if (!merged[id] || newer(row, merged[id])) {
          merged[id] = { value, updated_at: row.updated_at };
        }
      }
      save(merged);

      const pending = Object.entries(merged).filter(([, r]) => r.dirty);
      if (pending.length === 0) return;
      const { error: upErr } = await supabase.from("test_annotations").upsert(
        pending.map(([id, r]) => ({
          user_id: user.id,
          doc_id: id + suffix,
          strokes: [r.value],
          updated_at: r.updated_at,
        })),
        { onConflict: "user_id,doc_id" },
      );
      if (upErr) throw upErr;
      if (ns !== user.id) return;
      const after = { ...store.get() };
      for (const [id, sent] of pending) {
        if (after[id]?.updated_at === sent.updated_at) after[id] = { ...sent, dirty: false };
      }
      save(after);
    },
  };
}

const results = rowStore<TestResult>("--vysledek", "uceni_results_v1", (v) =>
  Array.isArray((v as TestResult | undefined)?.items),
);
export const useResults = results.store.use;
export const saveResult = results.put;
export const getResult = (testId: string) => results.store.get()[testId]?.value ?? null;

const helped = rowStore<{ rects: Rect[] }>("--rady", "uceni_helped_v1", (v) =>
  Array.isArray((v as { rects?: unknown } | undefined)?.rects),
);
export const useHelped = helped.store.use;
export const getHelped = (testId: string) => helped.store.get()[testId]?.value.rects ?? [];
export const setHelped = (testId: string, rects: Rect[]) => helped.put(testId, { rects });

const arches = rowStore<ArchData>("--arch", "uceni_arch_v1", (v) =>
  Boolean((v as ArchData | undefined)?.a && (v as ArchData).s),
);
export const useArches = arches.store.use;
export const getArch = (testId: string) => arches.store.get()[testId]?.value ?? EMPTY_ARCH;
export const saveArch = arches.put;

/** Zapíše místo s radou. Překrývající se výběry stejné úlohy spojí do jednoho. */
export function addHelped(testId: string, rect: Rect) {
  let joined = rect;
  const rest: Rect[] = [];
  for (const r of getHelped(testId)) {
    const w = Math.min(r.x + r.w, joined.x + joined.w) - Math.max(r.x, joined.x);
    const h = Math.min(r.y + r.h, joined.y + joined.h) - Math.max(r.y, joined.y);
    const smaller = Math.min(r.w * r.h, joined.w * joined.h);
    if (w <= 0 || h <= 0 || w * h < smaller * 0.5) {
      rest.push(r);
      continue;
    }
    const [x, y] = [Math.min(r.x, joined.x), Math.min(r.y, joined.y)];
    joined = {
      x,
      y,
      w: Math.max(r.x + r.w, joined.x + joined.w) - x,
      h: Math.max(r.y + r.h, joined.y + joined.h) - y,
    };
  }
  setHelped(testId, [...rest, joined]);
}

let syncing = false;
let syncAgain = false;

async function syncDone(): Promise<void> {
  const user = userStore.get();
  if (!user) return;
  if (syncing) {
    syncAgain = true;
    return;
  }
  syncing = true;
  syncStore.set("syncing");
  try {
    const { data, error } = await supabase
      .from("test_progress")
      .select("test_id, done, updated_at")
      .eq("user_id", user.id);
    if (error) throw error;
    if (ns !== user.id) return;

    const merged: DoneMap = { ...doneStore.get() };
    for (const row of data) {
      const remote = { done: row.done, updated_at: row.updated_at };
      if (!merged[row.test_id] || newer(remote, merged[row.test_id])) merged[row.test_id] = remote;
    }
    saveDone(merged);

    const pending = Object.entries(merged).filter(([, r]) => r.dirty);
    if (pending.length > 0) {
      const { error: upErr } = await supabase.from("test_progress").upsert(
        pending.map(([test_id, r]) => ({
          user_id: user.id,
          test_id,
          done: r.done,
          updated_at: r.updated_at,
        })),
        { onConflict: "user_id,test_id" },
      );
      if (upErr) throw upErr;
      if (ns !== user.id) return;
      const after = { ...doneStore.get() };
      for (const [id, sent] of pending) {
        if (after[id]?.updated_at === sent.updated_at) after[id] = { ...sent, dirty: false };
      }
      saveDone(after);
    }
    await pushPendingInk(user);
    await results.sync(user);
    await helped.sync(user);
    await arches.sync(user);
    syncStore.set("synced");
  } catch {
    syncStore.set("error");
  } finally {
    syncing = false;
    if (syncAgain) {
      syncAgain = false;
      void syncDone();
    }
  }
}

export async function loadInk(docId: string): Promise<InkStroke[]> {
  const space = ns;
  let local: InkRecord | undefined;
  try {
    local = await idbGet<InkRecord>("ink", inkKey(space, docId));
    if (!local && space !== "guest") {
      local = await idbGet<InkRecord>("ink", inkKey("guest", docId));
      if (local) local = { ...local, dirty: true };
    }
  } catch {
    // IndexedDB nedostupná (např. anonymní režim) – kreslí se jen do paměti
  }
  return local?.strokes ?? [];
}

/** Novější verze kresby ze Supabase, nebo null, když je lokální aktuální. */
export async function pullInk(docId: string): Promise<InkStroke[] | null> {
  const user = userStore.get();
  if (!user) return null;
  try {
    const { data, error } = await supabase
      .from("test_annotations")
      .select("strokes, updated_at")
      .eq("user_id", user.id)
      .eq("doc_id", docId)
      .maybeSingle();
    if (error) throw error;
    const local =
      (await idbGet<InkRecord>("ink", inkKey(user.id, docId))) ??
      (await idbGet<InkRecord>("ink", inkKey("guest", docId)));
    if (data && newer(data, local)) {
      const strokes = data.strokes as InkStroke[];
      await idbSet("ink", inkKey(user.id, docId), { strokes, updated_at: data.updated_at });
      return strokes;
    }
    if (local?.dirty) await pushInk(docId, local);
  } catch {
    syncStore.set("error");
  }
  return null;
}

/** Uloží kresbu lokálně. Vrací false, když se uložení nepodařilo. */
export async function saveInkLocal(docId: string, strokes: InkStroke[]): Promise<boolean> {
  const rec: InkRecord = { strokes, updated_at: new Date().toISOString(), dirty: true };
  try {
    await idbSet("ink", inkKey(ns, docId), rec);
    return true;
  } catch {
    return false;
  }
}

export async function pushInk(docId: string, record?: InkRecord): Promise<void> {
  const user = userStore.get();
  if (!user || ns !== user.id) return;
  try {
    const rec = record ?? (await idbGet<InkRecord>("ink", inkKey(user.id, docId)));
    if (!rec?.dirty) return;
    syncStore.set("syncing");
    const { error } = await supabase
      .from("test_annotations")
      .upsert(
        { user_id: user.id, doc_id: docId, strokes: rec.strokes, updated_at: rec.updated_at },
        { onConflict: "user_id,doc_id" },
      );
    if (error) throw error;
    const now = await idbGet<InkRecord>("ink", inkKey(user.id, docId));
    if (!now || now.updated_at === rec.updated_at) {
      await idbSet("ink", inkKey(user.id, docId), { ...rec, dirty: false });
    }
    syncStore.set("synced");
  } catch {
    syncStore.set("error");
  }
}

/** Odešle kresby, které vznikly bez účtu nebo bez internetu. */
async function pushPendingInk(user: User) {
  const pending = new Map<string, InkRecord>();
  for (const space of ["guest", user.id]) {
    for (const key of await idbKeys("ink")) {
      if (typeof key !== "string" || !key.startsWith(`${space}/`)) continue;
      const rec = await idbGet<InkRecord>("ink", key);
      const docId = key.slice(space.length + 1);
      // Vlastní kresba účtu má vždy přednost před kresbou hosta.
      if (rec?.dirty) pending.set(docId, rec);
      else pending.delete(docId);
    }
  }
  if (pending.size === 0) return;
  const { data, error } = await supabase
    .from("test_annotations")
    .select("doc_id, updated_at")
    .eq("user_id", user.id);
  if (error) throw error;
  const remote = new Map(data.map((r) => [r.doc_id as string, r as { updated_at: string }]));
  for (const [docId, rec] of pending) {
    if (newer(rec, remote.get(docId))) await pushInk(docId, rec);
  }
}

function switchNamespace(next: string) {
  if (next === ns) return;
  const guest = readJson<DoneMap>(doneKey("guest"), {});
  ns = next;
  writeJson(UID_KEY, next);
  const own = readJson<DoneMap>(doneKey(next), {});
  if (next !== "guest") {
    // První přihlášení na zařízení: přenes, co vzniklo bez účtu.
    for (const [id, rec] of Object.entries(guest)) {
      if (!own[id]) own[id] = { ...rec, dirty: true };
    }
  }
  saveDone(own);
  results.enter(next);
  helped.enter(next);
  arches.enter(next);
  namespaceStore.set(next);
}

export function initSync() {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    const user = session?.user ?? null;
    if (user) switchNamespace(user.id);
    // Bez internetu může relace dočasně chybět; data účtu skryjeme až po odhlášení.
    else if (event === "SIGNED_OUT") {
      if (ns !== "guest") entryStore.reset();
      switchNamespace("guest");
      dropAccountKeys();
    }
    if (user?.id === userStore.get()?.id) return;
    userStore.set(user);
    syncStore.set("local");
    // Volání klienta uvnitř callbacku by se zablokovalo, proto až po něm.
    if (user) {
      setTimeout(() => {
        void loadAccountKeys(user);
        void syncDone();
      }, 0);
    }
  });
  const retry = () => {
    if (document.visibilityState === "visible") void syncDone();
  };
  window.addEventListener("online", retry);
  document.addEventListener("visibilitychange", retry);
  return () => {
    data.subscription.unsubscribe();
    window.removeEventListener("online", retry);
    document.removeEventListener("visibilitychange", retry);
  };
}

export const getLastTest = () => readJson<string | null>(LAST_KEY, null);
export const setLastTest = (id: string) => void writeJson(LAST_KEY, id);

/** Smaže data jen v tomhle zařízení. */
export async function resetLocal(what: "done" | "results" | "ink" | "pdf" | "all") {
  if (what === "done" || what === "all") saveDone({});
  if (what === "results" || what === "all") results.reset();
  if (what === "ink" || what === "all") {
    helped.reset();
    arches.reset();
  }
  if (what === "ink" || what === "all") await idbClear("ink");
  if (what === "pdf" || what === "all") await idbClear("pdf");
  if (what === "all") {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("uceni_") || key.startsWith("cermat_")) localStorage.removeItem(key);
    }
  }
}
