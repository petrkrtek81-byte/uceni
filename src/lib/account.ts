import type { User } from "@supabase/supabase-js";
import { settingsStore, updateSettings } from "./settings";
import { supabase, supabaseAnonKey, supabaseUrl } from "./supabase";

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

const OFFLINE = "Databáze neodpovídá. Zkontroluj internet a zkus to znovu.";

function describe(error: { message: string; status?: number; code?: string }): string {
  if (/invalid login/i.test(error.message)) return "Jméno nebo heslo nesedí.";
  if (/already (registered|exists)/i.test(error.message)) return "Tenhle účet už existuje, přihlas se.";
  if (/not confirmed/i.test(error.message)) return "Nejdřív potvrď odkaz v e-mailu.";
  if (error.code === "over_email_send_rate_limit" || error.code === "email_address_not_authorized") {
    return "Potvrzovací e-mail teď nejde poslat. Zkus to později, nebo pokračuj bez přihlášení.";
  }
  if (error.code === "weak_password") return "Heslo je moc slabé, zvol delší.";
  if (!error.status) return OFFLINE;
  return `Nepovedlo se to: ${error.message}`;
}

/** Přihlásí se; vrací text chyby, nebo null. */
export async function signIn(name: string, password: string): Promise<string | null> {
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(name), password });
    return error && describe(error);
  } catch {
    return OFFLINE;
  }
}

/** Chce databáze potvrzovat e-mail? Jméno bez e-mailu by pak potvrdit nešlo. */
async function needsConfirmation(): Promise<boolean> {
  const res = await fetch(`${supabaseUrl}/auth/v1/settings`, {
    headers: { apikey: supabaseAnonKey },
    signal: AbortSignal.timeout(10_000),
  });
  return !(await res.json()).mailer_autoconfirm;
}

/** Vytvoří účet; vrací zprávu pro člověka, nebo null, když je rovnou přihlášený. */
export async function signUp(input: string, password: string): Promise<string | null> {
  const name = input.trim();
  try {
    if (!name.includes("@")) {
      if (!/^[\p{L}\d ._-]{2,40}$/u.test(name)) {
        return "Jméno může mít 2 až 40 znaků: písmena, číslice, mezeru, tečku a pomlčku.";
      }
      if (await needsConfirmation()) return "Pro nový účet je teď potřeba e-mail.";
    }
    const { data, error } = await supabase.auth.signUp({
      email: loginEmail(name),
      password,
      options: { data: name.includes("@") ? {} : { name } },
    });
    if (error) return describe(error);
    // U existujícího účtu Supabase kvůli soukromí nevrátí chybu, jen prázdné identity.
    if (data.user?.identities?.length === 0) return "Tenhle účet už existuje, přihlas se.";
    return data.session ? null : "Účet je vytvořený. Potvrď ho odkazem, který přišel e-mailem, a pak se přihlas.";
  } catch {
    return OFFLINE;
  }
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
