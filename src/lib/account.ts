import type { User } from "@supabase/supabase-js";
import { settingsStore, updateSettings } from "./settings";
import { supabase } from "./supabase";

/** Účty se jménem místo e-mailu; doména `.invalid` nikdy nikomu nepatří. */
const NAME_DOMAIN = "@uceni.invalid";

export function loginEmail(input: string): string {
  const name = input.trim();
  if (name.includes("@")) return name;
  const plain = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return plain.replace(/\s+/g, ".") + NAME_DOMAIN;
}

export function accountName(user: User): string {
  const email = user.email ?? "";
  if (!email.endsWith(NAME_DOMAIN)) return email;
  return (user.user_metadata.name as string) || email.slice(0, -NAME_DOMAIN.length);
}

/**
 * Gemini klíč účtu je řádek ve stejné tabulce jako kresby. Přečte ho jen
 * vlastník účtu (RLS) a není potřeba žádná další migrace.
 */
const KEY_DOC = "ucet--gemini";

function applyAccountKey(key: string) {
  const s = settingsStore.get();
  return updateSettings({
    geminiKey: key,
    keyFromAccount: true,
    deviceKey: s.keyFromAccount ? s.deviceKey : s.geminiKey,
  });
}

/** Vrátí zařízení jeho vlastní klíč; klíč z účtu v něm nezůstane. */
export function dropAccountKey() {
  const s = settingsStore.get();
  if (s.keyFromAccount) {
    updateSettings({ geminiKey: s.deviceKey, keyFromAccount: false, deviceKey: "" });
  }
}

export async function loadAccountKey(user: User) {
  const { data, error } = await supabase
    .from("test_annotations")
    .select("strokes")
    .eq("user_id", user.id)
    .eq("doc_id", KEY_DOC)
    .maybeSingle();
  if (error) return; // bez spojení platí naposledy načtený klíč
  const { data: now } = await supabase.auth.getSession();
  if (now.session?.user.id !== user.id) return; // mezitím odhlášeno
  const key = (data?.strokes as Array<{ key?: unknown }> | undefined)?.[0]?.key;
  if (typeof key === "string" && key) applyAccountKey(key);
  else dropAccountKey();
}

/** Uloží klíč k účtu, prázdný ho smaže. Vrací, jestli je v účtu. */
export async function saveAccountKey(user: User, key: string): Promise<boolean> {
  const { error } = await supabase.from("test_annotations").upsert(
    {
      user_id: user.id,
      doc_id: KEY_DOC,
      strokes: key ? [{ key }] : [],
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,doc_id" },
  );
  if (error) return false;
  if (key) return applyAccountKey(key);
  dropAccountKey();
  return true;
}
