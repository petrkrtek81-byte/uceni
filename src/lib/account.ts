import type { User } from "@supabase/supabase-js";
import { isProvider } from "./providers";
import { firstProvider, settingsStore, updateSettings, type AiAccess } from "./settings";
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
 * Klíče pro AI jsou řádek ve stejné tabulce jako kresby. Přečte ho jen
 * vlastník účtu (RLS) a není potřeba žádná další migrace.
 */
const KEY_DOC = "ucet--gemini";

function applyAccountKeys({ provider, keys }: AiAccess) {
  const s = settingsStore.get();
  return updateSettings({
    provider,
    keys,
    keyFromAccount: true,
    ...(!s.keyFromAccount && { deviceAi: { provider: s.provider, keys: s.keys } }),
  });
}

/** Vrátí zařízení jeho vlastní klíče; klíče z účtu v něm nezůstanou. */
export function dropAccountKeys() {
  const s = settingsStore.get();
  if (!s.keyFromAccount) return;
  updateSettings({
    ...(s.deviceAi ?? { provider: firstProvider(), keys: {} }),
    keyFromAccount: false,
    deviceAi: null,
  });
}

const hasKey = (keys: AiAccess["keys"]) => Object.values(keys).some(Boolean);

export async function loadAccountKeys(user: User) {
  const { data, error } = await supabase
    .from("test_annotations")
    .select("strokes")
    .eq("user_id", user.id)
    .eq("doc_id", KEY_DOC)
    .maybeSingle();
  if (error) return; // bez spojení platí naposledy načtené klíče
  const { data: now } = await supabase.auth.getSession();
  if (now.session?.user.id !== user.id) return; // mezitím odhlášeno
  const row = (data?.strokes as Array<Record<string, unknown>> | undefined)?.[0];
  const keys: AiAccess["keys"] = {};
  // Gemini je v řádku pod jménem „key“, protože tam byl první.
  for (const [name, value] of Object.entries(row ?? {})) {
    const id = name === "key" ? "gemini" : name;
    if (isProvider(id) && typeof value === "string" && value) keys[id] = value;
  }
  if (hasKey(keys)) {
    applyAccountKeys({ keys, provider: isProvider(row?.provider) ? row.provider : firstProvider(keys) });
  } else dropAccountKeys();
}

const USER_TABLES = [
  "test_annotations",
  "test_progress",
  "user_attempts",
  "user_progress",
  "topic_stats",
  "study_sessions",
];

/** Smaže z databáze všechno kromě samotného přihlášení. */
export async function deleteAccountData(user: User) {
  for (const table of USER_TABLES) {
    const { error } = await supabase.from(table).delete().eq("user_id", user.id);
    if (error) throw error;
  }
}

/** Změní klíče nebo volbu AI v účtu. Vrací, jestli se to povedlo. */
export async function saveAccountKeys(user: User, patch: Partial<AiAccess>): Promise<boolean> {
  const s = settingsStore.get();
  const provider = patch.provider ?? s.provider;
  // Klíče vložené v zařízení před přihlášením se do účtu samy nepřidají.
  const keys = { ...(s.keyFromAccount && s.keys), ...patch.keys };
  const { gemini = "", ...others } = keys;
  const any = hasKey(keys);
  const { error } = await supabase.from("test_annotations").upsert(
    {
      user_id: user.id,
      doc_id: KEY_DOC,
      strokes: any ? [{ key: gemini, ...others, provider }] : [],
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,doc_id" },
  );
  if (error) return false;
  if (any) return applyAccountKeys({ provider, keys });
  dropAccountKeys();
  return true;
}
