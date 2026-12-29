import { createStore, readJson, writeJson } from "./store";

export type ExplainStyle = "mama" | "strucne" | "podrobne";
export type FingerMode = "auto" | "pen-only" | "draw";
export type Paper = "dark" | "white";

export interface Settings {
  /** Klíč, který se právě používá: z účtu, jinak vložený v zařízení. */
  geminiKey: string;
  /** Je `geminiKey` z přihlášeného účtu? Po odhlášení ze zařízení zmizí. */
  keyFromAccount: boolean;
  /** Vlastní klíč zařízení, odložený po dobu přihlášení. */
  deviceKey: string;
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
  geminiKey: "",
  keyFromAccount: false,
  deviceKey: "",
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
  const saved = readJson<Partial<Settings>>(KEY, {});
  if (!saved.version) delete saved.paper;
  return { ...DEFAULTS, ...saved, version: DEFAULTS.version };
}

export const settingsStore = createStore<Settings>(load());

export function updateSettings(patch: Partial<Settings>): boolean {
  const next = { ...settingsStore.get(), ...patch };
  settingsStore.set(next);
  return writeJson(KEY, next);
}

export const useSettings = settingsStore.use;
