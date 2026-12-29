import { createClient } from "@supabase/supabase-js";
import { directTutor, type TutorPayload } from "./gemini";
import { activeKey, settingsStore } from "./settings";

const FALLBACK_URL = "https://ijtbcgpazluealgdvkyb.supabase.co";
const FALLBACK_ANON_KEY = "sb_publishable_npjOmcyzGaVly1OhRWzapg_xELyVv09";

export const DEFAULT_SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL || FALLBACK_URL;
const DEFAULT_SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_ANON_KEY || FALLBACK_ANON_KEY;

const custom = settingsStore.get();
const useCustom = Boolean(custom.supabaseUrl && custom.supabaseKey);

export const supabaseUrl = useCustom ? custom.supabaseUrl : DEFAULT_SUPABASE_URL;
export const supabaseAnonKey = useCustom ? custom.supabaseKey : DEFAULT_SUPABASE_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

/** Vrátí text chyby, pokud konfigurace nepatří do prohlížeče nebo je neplatná. */
export function validateSupabaseConfig(url: string, key: string): string | null {
  if (!url && !key) return null;
  if (!url || !key) return "Vyplň adresu i klíč, nebo nech obojí prázdné.";
  try {
    const u = new URL(url);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !local) return "Adresa musí začínat https://";
  } catch {
    return "Adresa projektu není platná.";
  }
  if (key.startsWith("sb_secret_")) {
    return "Tohle je tajný klíč. Do aplikace patří jen veřejný (publishable / anon) klíč.";
  }
  const payload = key.split(".")[1];
  if (payload) {
    try {
      const role = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))).role;
      if (role === "service_role") {
        return "Tohle je service_role klíč. Do aplikace patří jen veřejný (anon) klíč.";
      }
    } catch {
      // nejde o JWT – neřešíme
    }
  }
  return null;
}

export type ConnectionStatus = "ok" | "missing_tables" | "bad_key" | "unreachable";

export async function testSupabase(url: string, key: string): Promise<ConnectionStatus> {
  const base = (url || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  const apikey = key || DEFAULT_SUPABASE_KEY;
  try {
    const res = await fetch(`${base}/rest/v1/test_progress?select=test_id&limit=1`, {
      headers: { apikey },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) return "ok";
    const body = await res.text();
    if (res.status === 404 || /PGRST205|42P01/.test(body)) return "missing_tables";
    // 42501 = tabulka existuje, ale nepřihlášený na ni nemá právo – to je správně.
    if (/42501|permission denied/.test(body)) return "ok";
    if (res.status === 401 || res.status === 403) return "bad_key";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

export interface TutorResponse {
  reply: string;
  model_used?: string;
}

/** AI pro sekci Trénink: vlastní klíč z Nastavení, jinak Edge Function. */
export async function callGeminiTutor(payload: TutorPayload): Promise<TutorResponse> {
  if (activeKey(settingsStore.get())) return directTutor(payload);

  const { data, error } = await supabase.functions.invoke("gemini-tutor", { body: payload });
  if (error) {
    throw new Error("AI není dostupná. Vlož svůj API klíč v Nastavení.");
  }
  if (data?.error) throw new Error(data.error);
  return data as TutorResponse;
}
