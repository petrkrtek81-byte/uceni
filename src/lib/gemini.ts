import { DEFAULT_MODEL, settingsStore, type ExplainStyle } from "./settings";

const API = "https://generativelanguage.googleapis.com/v1beta";

/** Když zvolený model není dostupný nebo je vyčerpaná kvóta, zkusí se další. */
const FALLBACK_MODELS = [DEFAULT_MODEL, "gemini-flash-lite-latest", "gemini-pro-latest"];

interface Part {
  text?: string;
  inline_data?: { mime_type: string; data: string };
}

export interface ChatTurn {
  role: "user" | "model";
  parts: Part[];
}

export type ExplainLevel = "simpler" | "deeper";

const BASE_SYSTEM = `Jsi trpělivý a laskavý doučovatel, který pomáhá s testy CERMAT (jednotná přijímací zkouška na střední školu). Mluvíš česky a tykáš.
Pravidla:
- Začni rovnou věcí. Žádné úvodní fráze, pochvaly ani opakování zadání slovo od slova.
- Piš obyčejnými slovy a v krátkých větách. Když se odbornému slovu nejde vyhnout, hned ho vysvětli.
- Každý krok musí jít pochopit bez předchozích znalostí. Řekni nejen CO udělat, ale i PROČ.
- Výsledek si před odesláním v duchu přepočítej.
- Matematické výrazy piš v LaTeXu mezi $...$. Nepoužívej tabulky ani nadpisy s #.
- Klíčové věci zvýrazni **tučně**. Kroky čísluj 1. 2. 3.
- Pokud je ve výřezu rukopis (psaní tužkou), je to vlastní pokus o řešení. Když je v něm chyba, laskavě ukaž kde.
- Pokud ve výřezu chybí část zadání nutná k vyřešení, zkus ji najít v přiloženém textu stránky. Když tam není, řekni, co má člověk označit navíc.`;

export const STYLE_LABEL: Record<ExplainStyle, { title: string; hint: string }> = {
  mama: { title: "Jako pro mámu", hint: "Polopatě, lidsky, s příkladem ze života" },
  strucne: { title: "Stručně", hint: "Jen to nejdůležitější ve třech bodech" },
  podrobne: { title: "Krok za krokem", hint: "Každý krok zvlášť i s důvodem" },
};

const STYLE_PROMPT: Record<ExplainStyle, string> = {
  mama: `Styl „jako pro mámu“: vysvětluj člověku, který školu viděl naposledy před třiceti lety a trochu se toho bojí. Použij jedno přirovnání z běžného života (nákup, vaření, dělení pizzy), pokud opravdu pomůže. Stavba odpovědi: jednou větou o co jde, pak 2 až 4 jednoduché kroky, nakonec řádek „**Výsledek:** …“. Celkem nejvýš asi 120 slov.`,
  strucne: `Styl „stručně“: nejvýš 3 krátké body a řádek „**Výsledek:** …“. Dohromady nejvýš 60 slov.`,
  podrobne: `Styl „krok za krokem“: projdi řešení po malých krocích, u každého řekni důvod, vyřeš všechny části označené úlohy a na konci přidej „**Výsledek:** …“ a jeden tip, jak si to zkontrolovat. Nejvýš asi 250 slov.`,
};

const LEVEL_PROMPT: Record<ExplainLevel, string> = {
  simpler: `Pořád je to moc složité. Vysvětli totéž ještě mnohem jednodušeji: kratší věty, žádný odborný pojem, malá čísla nebo příklad z kuchyně či obchodu. Nejvýš asi 80 slov. Neopakuj předchozí formulace.`,
  deeper: `Teď to rozveď podrobněji: rozepiš každý krok zvlášť, u každého řekni proč se dělá, ukaž mezivýpočty, upozorni na častou chybu a nakonec ukaž, jak si výsledek ověřit.`,
};

export function buildExplainTurn(input: {
  imageBase64: string;
  mimeType: string;
  testTitle: string;
  isKey: boolean;
  regionText: string;
  pageText: string;
  style: ExplainStyle;
}): ChatTurn {
  const text = [
    `Test: ${input.testTitle}${input.isKey ? " (klíč správných řešení)" : ""}.`,
    "Na obrázku je část testu, kterou si člověk označil. Vysvětli právě ji.",
    STYLE_PROMPT[input.style],
    input.regionText && `Text z označeného výřezu (vzorce mohou být rozbité, věř obrázku):\n${input.regionText}`,
    input.pageText && `Text okolní stránky jen pro souvislosti:\n${input.pageText}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    role: "user",
    parts: [{ inline_data: { mime_type: input.mimeType, data: input.imageBase64 } }, { text }],
  };
}

export function buildLevelTurn(level: ExplainLevel): ChatTurn {
  return { role: "user", parts: [{ text: LEVEL_PROMPT[level] }] };
}

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly retryModel: boolean,
    readonly needsKey = false,
  ) {
    super(message);
  }
}

function describeError(status: number, body: string): GeminiError {
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(body) || status === 401) {
    return new GeminiError("Gemini klíč neplatí. Zkontroluj ho v Nastavení.", false, true);
  }
  if (status === 403) {
    return new GeminiError("Tenhle Gemini klíč nemá povolený přístup.", false, true);
  }
  if (status === 429) {
    return new GeminiError("Vyčerpaný limit Gemini. Zkus to za chvíli znovu.", true);
  }
  if (status === 404) return new GeminiError("Zvolený model Gemini není dostupný.", true);
  if (status >= 500) return new GeminiError("Gemini je teď přetížené. Zkus to znovu.", true);
  let detail = "";
  try {
    detail = JSON.parse(body)?.error?.message ?? "";
  } catch {
    // tělo není JSON
  }
  return new GeminiError(`Gemini vrátilo chybu ${status}. ${detail}`.trim(), false);
}

async function streamModel(
  model: string,
  key: string,
  system: string,
  turns: ChatTurn[],
  onText: (full: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${API}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: turns,
        generationConfig: { temperature: 0.3, maxOutputTokens: 8192 },
      }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new GeminiError("Nejde se připojit ke Gemini. Zkontroluj internet.", false);
  }
  if (!res.ok || !res.body) throw describeError(res.status, await res.text());

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  let blocked = false;

  const consume = (line: string) => {
    if (!line.startsWith("data:")) return;
    let data;
    try {
      data = JSON.parse(line.slice(5));
    } catch {
      return;
    }
    if (data?.promptFeedback?.blockReason) blocked = true;
    const parts: Array<{ text?: string; thought?: boolean }> =
      data?.candidates?.[0]?.content?.parts ?? [];
    const chunk = parts.map((p) => (p.thought ? "" : (p.text ?? ""))).join("");
    if (chunk) {
      full += chunk;
      onText(full);
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = done ? "" : (lines.pop() ?? "");
    lines.forEach(consume);
    if (done) break;
  }

  if (!full.trim()) {
    throw blocked
      ? new GeminiError("Gemini odmítlo tenhle výřez zpracovat. Zkus označit jinou část.", false)
      : new GeminiError("Gemini nic neodpovědělo. Zkus to znovu.", true);
  }
  return full.trim();
}

export async function generate(
  turns: ChatTurn[],
  onText: (full: string) => void,
  signal?: AbortSignal,
  system = BASE_SYSTEM,
): Promise<{ text: string; model: string }> {
  const { geminiKey, geminiModel } = settingsStore.get();
  if (!geminiKey) throw new GeminiError("Chybí Gemini API klíč.", false, true);

  let first: unknown;
  for (const model of [...new Set([geminiModel, ...FALLBACK_MODELS])]) {
    try {
      return { text: await streamModel(model, geminiKey, system, turns, onText, signal), model };
    } catch (err) {
      first ??= err;
      if (signal?.aborted || !(err instanceof GeminiError) || !err.retryModel) throw err;
    }
  }
  throw first;
}

/** Ověří klíč a vrátí modely, které umí generovat text. */
export async function listModels(key: string): Promise<string[]> {
  let res: Response;
  try {
    res = await fetch(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
  } catch {
    throw new GeminiError("Nejde se připojit ke Gemini. Zkontroluj internet.", false);
  }
  if (!res.ok) throw describeError(res.status, await res.text());
  const data = await res.json();
  return ((data.models ?? []) as Array<{ name: string; supportedGenerationMethods?: string[] }>)
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => /^gemini-/.test(n) && !/tts|image|audio|live|embedding|robotics|computer|transcribe|omni|customtools/.test(n))
    .sort();
}

export interface TutorPayload {
  action: "explain" | "check_canvas";
  subject: string;
  question_text: string;
  options?: string[] | null;
  correct_answer?: string;
  user_answer?: string;
  explanation?: string;
  image_base64?: string;
}

/** Stejné akce jako Edge Function gemini-tutor, ale přímo s klíčem uživatele. */
export async function directTutor(p: TutorPayload): Promise<{ reply: string; model_used: string }> {
  const parts: Part[] = [];
  if (p.image_base64) {
    const m = /^data:(image\/[\w.+-]+);base64,(.*)$/s.exec(p.image_base64);
    if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
  }
  parts.push({
    text: [
      `Předmět: ${p.subject === "cestina" ? "Český jazyk" : "Matematika"}.`,
      p.action === "check_canvas"
        ? "Zkontroluj ručně psaný postup na obrázku: jednou větou řekni, kde je chyba, a pak ukaž správný krok."
        : STYLE_PROMPT[settingsStore.get().explainStyle],
      `Zadání:\n${p.question_text}`,
      p.options && `Možnosti: ${JSON.stringify(p.options)}`,
      p.correct_answer && `Správná odpověď: ${p.correct_answer}`,
      p.user_answer && `Odpověď žáka: ${p.user_answer}`,
      p.explanation && `Podklad k postupu: ${p.explanation}`,
    ]
      .filter(Boolean)
      .join("\n"),
  });
  const res = await generate([{ role: "user", parts }], () => {});
  return { reply: res.text, model_used: res.model };
}
