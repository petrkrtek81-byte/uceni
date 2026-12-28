import { createStore, readJson, writeJson } from "./store";

export type ExplainStyle = "mama" | "strucne" | "podrobne";
export type FingerMode = "auto" | "pen-only" | "draw";
export type Paper = "dark" | "white";

export interface Settings {
  geminiKey: string;
  geminiModel: string;
  explainStyle: ExplainStyle;
  /** Vysvětlit hned po označení, bez potvrzovacího tlačítka. */
  autoExplain: boolean;
  finger: FingerMode;
  pressure: boolean;
  paper: Paper;
  supabaseUrl: string;
  supabaseKey: string;
}

const KEY = "uceni_settings_v1";

export const DEFAULT_MODEL = "gemini-flash-latest";

const DEFAULTS: Settings = {
  geminiKey: "",
  geminiModel: DEFAULT_MODEL,
  explainStyle: "mama",
  autoExplain: false,
  finger: "auto",
  pressure: true,
  paper: "dark",
  supabaseUrl: "",
  supabaseKey: "",
};

export const settingsStore = createStore<Settings>({
  ...DEFAULTS,
  ...readJson<Partial<Settings>>(KEY, {}),
});

export function updateSettings(patch: Partial<Settings>): boolean {
  const next = { ...settingsStore.get(), ...patch };
  settingsStore.set(next);
  return writeJson(KEY, next);
}

export const useSettings = settingsStore.use;
