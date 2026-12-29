import { createStore, readJson, writeJson } from "./store";

export type ExplainStyle = "mama" | "strucne" | "podrobne";
export type FingerMode = "auto" | "pen-only" | "draw";
export type Provider = "gemini" | "openrouter" | "deepseek" | "claude";
/** Zvolená AI a klíče ke všem, které má člověk vyplněné. */
export interface AiAccess {
  provider: Provider;
  keys: Partial<Record<Provider, string>>;
}
export type Paper = "dark" | "white";

export interface Settings extends AiAccess {
  /** Jsou klíče z přihlášeného účtu? Po odhlášení ze zařízení zmizí. */
  keyFromAccount: boolean;
  /** Vlastní klíče a volba zařízení, odložené po dobu přihlášení. */
  deviceAi: AiAccess | null;
  geminiModel: string;
  explainStyle: ExplainStyle;
  /** Vysvětlit hned po označení, bez potvrzovacího tlačítka. */
  autoExplain: boolean;
  finger: FingerMode;
  pressure: boolean;
  paper: Paper;
  /** Od verze 2 je výchozí bílý papír; starší uložená volba se zahodí. */
  version: number;
  supabaseUrl: string;
  supabaseKey: string;
}

const KEY = "uceni_settings_v1";

export const DEFAULT_MODEL = "gemini-flash-latest";

const DEFAULTS: Settings = {
  provider: "gemini",
  keys: {},
  keyFromAccount: false,
  deviceAi: null,
  geminiModel: DEFAULT_MODEL,
  explainStyle: "mama",
  autoExplain: false,
  finger: "auto",
  pressure: true,
  paper: "white",
  version: 2,
  supabaseUrl: "",
  supabaseKey: "",
};

function load(): Settings {
  const { geminiKey, deviceKey, ...saved } = readJson<
    Partial<Settings> & { geminiKey?: string; deviceKey?: string }
  >(KEY, {});
  if (!saved.version) delete saved.paper;
  // Dřív byl jen Gemini klíč.
  if (geminiKey) saved.keys = { gemini: geminiKey, ...saved.keys };
  if (deviceKey) saved.deviceAi ??= { provider: "gemini", keys: { gemini: deviceKey } };
  return { ...DEFAULTS, ...saved, version: DEFAULTS.version };
}

export const settingsStore = createStore<Settings>(load());

export function updateSettings(patch: Partial<Settings>): boolean {
  const next = { ...settingsStore.get(), ...patch };
  settingsStore.set(next);
  return writeJson(KEY, next);
}

/** Klíč pro AI, která je právě zvolená. */
export const activeKey = (s: AiAccess) => s.keys[s.provider] ?? "";

export const useSettings = settingsStore.use;
