import type { Provider } from "./settings";

interface ProviderInfo {
  name: string;
  hint: string;
  placeholder: string;
  /** Komu se posílají obrázky testu. */
  sentTo: string;
}

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  gemini: {
    name: "Gemini",
    hint: "Od Googlu, zdarma s denním limitem",
    placeholder: "Vlož klíč z Google AI Studia",
    sentTo: "službě Google Gemini",
  },
  openrouter: {
    name: "OpenRouter",
    hint: "Zdarma, 50 dotazů denně, slabší modely",
    placeholder: "Vlož klíč, začíná na sk-or-",
    sentTo: "službě OpenRouter a provozovatelům jejích bezplatných modelů",
  },
  deepseek: {
    name: "DeepSeek",
    hint: "Placený z dobitého kreditu, levný",
    placeholder: "Vlož klíč, začíná na sk-",
    sentTo: "čínské službě DeepSeek",
  },
  claude: {
    name: "Claude",
    hint: "Od Anthropicu, placený, dražší",
    placeholder: "Vlož klíč, začíná na sk-ant-",
    sentTo: "službě Claude od Anthropicu",
  },
};

export const isProvider = (v: unknown): v is Provider =>
  typeof v === "string" && Object.hasOwn(PROVIDERS, v);
