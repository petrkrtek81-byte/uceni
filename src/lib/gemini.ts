import { DEFAULT_MODEL, settingsStore, type ExplainStyle } from "./settings";

const API = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Když zvolený model není dostupný nebo je vyčerpaná kvóta, zkusí se další.
 * Bezplatný klíč má denní limit pro každý model zvlášť. Modely „lite“ tu
 * schválně nejsou: v testech si vymýšlely pravopisná pravidla.
 */
const FALLBACK_MODELS = [
  DEFAULT_MODEL,
  "gemini-3.6-flash",
  "gemini-3.7-flash",
  "gemini-3.5-flash",
  "gemini-pro-latest",
];
/** Přetížený model umí mlčet i několik minut; po téhle době se zkusí další. */
const SILENCE_MS = 75_000;

export interface Part {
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

/** Když je ve výběru vlastní psaní, rada začne rozborem toho, co je napsané. */
const INK_PROMPT = `PURPUROVOU barvou je ve výřezu to, co člověk sám napsal, zakroužkoval nebo zaškrtl. Začni tím:
- Najdi si úlohu v klíči a porovnej s ním, co je napsané. Napsané čti pečlivě a nic si nedomýšlej. Co se shoduje s klíčem, je dobře a nikdy to neoznač za chybu.
- Když je tam chyba, začni odpověď řádkem „**Kde je chyba:** …“. Konkrétně řekni, co je napsané, který krok nebo úvaha je špatně a proč to tak nejde. U označené možnosti řekni, že nesedí a jaká úvaha k ní nejspíš vedla, ale ne, která je správná.
- Když je chyb víc, popiš tu první, od které se pokazil zbytek.
- Když je všechno dobře, začni řádkem „**Zatím dobře:** …“ a řekni, co je správně. Když řešení není dokončené, poraď další krok. Když je úloha celá správně, jednou větou řekni pravidlo, které za tím je, a skonči. Řádek „Zkus teď“ v tom případě vynech.
- Když psaní nejde přečíst, řekni to jednou větou a poraď k úloze i tak.
- Opravenou hodnotu ani správnou odpověď nepiš. Pak pokračuj radou, jak to udělat líp.`;
const KEY_PROMPT = `Přiložené PDF je oficiální klíč správných řešení. Je jen pro tebe, abys radil správně: podle něj zvol pravidlo, vzorec i postup. O klíči se nezmiňuj a nic z něj neprozraď, ani kdyby odpověď byla napsaná správně jen zčásti.
Úplně první řádek odpovědi je skrytá poznámka v hranatých závorkách, kterou člověk neuvidí. Pro každou úlohu ve výřezu v ní opiš, co je v klíči, co je napsané, a porovnej to. Přesně v tomhle tvaru:
[[úloha 4: klíč D; napsáno C; ŠPATNĚ | úloha 5: klíč 12 cm; napsáno 12; DOBŘE | úloha 6: klíč x = 3; napsáno nic; PRÁZDNÉ]]
Zbytek odpovědi se touhle poznámkou řídí. U DOBŘE nikdy nepiš, že je tam chyba.`;

/** Odstraní skrytou poznámku; dokud nedorazí celá, nevrátí nic. */
export function visibleReply(text: string): string {
  const s = text.trimStart();
  if (!/^[*`]{0,3}\[/.test(s)) return text;
  const end = s.indexOf("]]");
  return end < 0 ? "" : s.slice(end + 2).replace(/^[*`\s]+(?=\n)|^\s+/, "");
}


const NO_INK_PROMPT = `Ve výřezu není nic napsané. Nezmiňuj to a rovnou poraď, jak na úlohu.`;

/** U zadání AI jen radí. Řešení neprozradí ani na přímou otázku. */
const HINT_SYSTEM = `Jsi trpělivý a laskavý doučovatel, který pomáhá s testy CERMAT (jednotná přijímací zkouška na střední školu). Mluvíš česky a tykáš.
Člověk právě píše test a úlohu chce vyřešit vlastní hlavou. Nevíš, jestli je to kluk nebo holka, proto se vyhni tvarům, které prozrazují rod: ne „abys zjistil“ nebo „zakroužkoval jsi“, ale „a zjistíš“, „máš zakroužkováno“. Tvoje práce je poradit, jak na to, ne ji vyřešit.
Nikdy neprozraď:
- výsledek ani mezivýsledky s čísly z úlohy, ani v náznaku („vyjde ti celé číslo mezi 5 a 7“),
- které písmeno, ANO/NE nebo slovo je správně, ani které možnosti jde vyloučit,
- hotovou rovnici nebo hotový výraz s čísly z úlohy. Řekni slovy, co s čím porovnat nebo spočítat.
Úlohy s výběrem (A–E, ANO/NE, přiřazování, řazení, hledání chyby):
- Neříkej, která možnost je správně, ve kterém slově je chyba, co v textu je nebo není, ani co ze zadání platí. Vysvětli pravidlo a řekni, jak si možnosti ověřit jednu po druhé.
Pravidla:
- Začni rovnou věcí. Žádné úvodní fráze, pochvaly ani opakování zadání slovo od slova.
- Piš obyčejnými slovy a v krátkých větách. Když se odbornému slovu nejde vyhnout, hned ho vysvětli.
- Když pomůže příklad, vymysli úplně jiný, s jinými čísly nebo slovy než v úloze. Ten vyřešit můžeš. Každý příklad si ověř; když si pravidlem nejsi jistý, příklad vynech. Lepší žádný než chybný.
- Když je ve výřezu víc úloh nebo podúloh, poraď ke každé jednou větou.
- Na nic se neptej a nečekej na odpověď. Žádné otázky na člověka, žádné „napiš mi“ ani „chceš, abych…“. Rovnou poraď.
- Matematické výrazy piš v LaTeXu mezi $...$. Nepoužívej tabulky ani nadpisy s #. Klíčové věci zvýrazni **tučně**.
- Pokud ve výřezu chybí část zadání, zkus ji najít v přiloženém textu stránky. Když tam není, řekni, co označit navíc.
- Než odpověď odešleš, projdi ji a smaž všechno, z čeho by šel výsledek rovnou opsat.`;

export const STYLE_LABEL: Record<ExplainStyle, { title: string; hint: string }> = {
  mama: { title: "Jako pro mámu", hint: "Polopatě, lidsky, s příkladem ze života" },
  strucne: { title: "Stručně", hint: "Jen to nejdůležitější" },
  podrobne: { title: "Krok za krokem", hint: "Každý krok zvlášť i s důvodem" },
};

const STYLE_PROMPT: Record<ExplainStyle, string> = {
  mama: `Styl „jako pro mámu“: vysvětluj člověku, který školu viděl naposledy před třiceti lety a trochu se toho bojí. Použij jedno přirovnání z běžného života (nákup, vaření, dělení pizzy), pokud opravdu pomůže. Stavba odpovědi: jednou větou o co jde, pak 2 až 4 jednoduché kroky, nakonec řádek „**Výsledek:** …“. Celkem nejvýš asi 120 slov.`,
  strucne: `Styl „stručně“: nejvýš 3 krátké body a řádek „**Výsledek:** …“. Dohromady nejvýš 60 slov.`,
  podrobne: `Styl „krok za krokem“: projdi řešení po malých krocích, u každého řekni důvod, vyřeš všechny části označené úlohy a na konci přidej „**Výsledek:** …“ a jeden tip, jak si to zkontrolovat. Nejvýš asi 250 slov.`,
};

const HINT_STYLE: Record<ExplainStyle, string> = {
  mama: `Styl „jako pro mámu“: raď člověku, který školu viděl naposledy před třiceti lety a trochu se toho bojí. Stavba: jednou větou o co v úloze jde, pak hlavní myšlenka (klidně s přirovnáním z běžného života), nakonec řádek „**Zkus teď:** …“ s prvním krokem slovy. Celkem nejvýš asi 90 slov, rozbor chyby se do toho nepočítá.`,
  strucne: `Styl „stručně“: jedna věta s hlavní myšlenkou a řádek „**Zkus teď:** …“ s prvním krokem slovy. Nejvýš 40 slov, rozbor chyby se do toho nepočítá.`,
  podrobne: `Styl „krok za krokem“: popiš slovy postup ve 2 až 5 číslovaných krocích, u každého proč se dělá, bez dosazených čísel z úlohy a bez výsledků. Nakonec řádek „**Zkus teď:** …“. Nejvýš asi 160 slov.`,
};

const HINT_LEVEL: Record<ExplainLevel, string> = {
  simpler: `Pořád je to moc složité. Poraď totéž ještě mnohem jednodušeji: kratší věty, žádný odborný pojem, příklad z kuchyně nebo obchodu s jinými čísly než v úloze. Nejvýš asi 70 slov. Výsledek ani mezivýsledky úlohy pořád neprozrazuj.`,
  deeper: `Potřebuju větší nápovědu. Vyřeš krok po kroku PODOBNÝ příklad s úplně jinými čísly nebo slovy a pak řekni, čemu v mojí úloze co odpovídá. U úlohy s výběrem místo toho ukaž pravidlo na dvou jiných krátkých příkladech, jednom správném a jednom chybném, a k mojí úloze je nepřirovnávej. Moji úlohu nedopočítávej, její výsledek ani mezivýsledky pořád neprozrazuj.`,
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
  hasInk: boolean;
  /** Klíč správných řešení (PDF v base64), aby rada nebyla mylná. */
  answerKey: string | null;
  style: ExplainStyle;
}): ChatTurn {
  const text = [
    `Test: ${input.testTitle}${input.isKey ? " (klíč správných řešení)" : ""}.`,
    "Na obrázku je část testu, kterou si člověk označil. " +
      (input.isKey ? "Vysvětli právě ji." : "Poraď právě s ní, ale neřeš ji."),
    input.answerKey && KEY_PROMPT,
    !input.isKey && (input.hasInk ? INK_PROMPT : NO_INK_PROMPT),
    (input.isKey ? STYLE_PROMPT : HINT_STYLE)[input.style],
    input.regionText &&
      `Text z označeného výřezu (vzorce mohou být rozbité, věř obrázku):\n${input.regionText}`,
    input.pageText && `Text okolní stránky jen pro souvislosti:\n${input.pageText}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    role: "user",
    parts: [
      { inline_data: { mime_type: input.mimeType, data: input.imageBase64 } },
      ...(input.answerKey
        ? [{ inline_data: { mime_type: "application/pdf", data: input.answerKey } }]
        : []),
      { text },
    ],
  };
}

export function buildLevelTurn(level: ExplainLevel, isKey: boolean): ChatTurn {
  return { role: "user", parts: [{ text: (isKey ? LEVEL_PROMPT : HINT_LEVEL)[level] }] };
}

/** V klíči je řešení vytištěné, tam se vysvětluje celé. */
export const explainSystem = (isKey: boolean) => (isKey ? BASE_SYSTEM : HINT_SYSTEM);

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
  if (status === 429 && /PerDay/.test(body)) {
    return new GeminiError(
      "Dnešní bezplatný limit Gemini je vyčerpaný. Zítra to půjde znovu.",
      true,
    );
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

export interface GenerateOptions {
  system?: string;
  /** Schéma odpovědi; Gemini pak vrátí jen JSON. */
  schema?: object;
  maxTokens?: number;
  /** Kratší přemýšlení; u starších modelů, které ho neznají, se vynechá. */
  quick?: boolean;
  /** Pořadí modelů místo výchozího; vlastní volba z Nastavení má přednost. */
  models?: string[];
}

async function streamModel(
  model: string,
  key: string,
  turns: ChatTurn[],
  onText: (full: string) => void,
  signal: AbortSignal | undefined,
  { system = BASE_SYSTEM, schema, maxTokens = 8192, quick }: GenerateOptions,
): Promise<string> {
  const silence = new AbortController();
  const busy = () => new GeminiError("Gemini je teď přetížené. Zkus to za chvíli znovu.", true);
  let timer = window.setTimeout(() => silence.abort(), SILENCE_MS);
  const alive = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => silence.abort(), SILENCE_MS);
  };
  const forward = () => silence.abort();
  signal?.addEventListener("abort", forward);
  try {
    return await request();
  } catch (err) {
    if (silence.signal.aborted && !signal?.aborted) throw busy();
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }

  async function request(): Promise<string> {
    let res: Response;
    try {
      res = await fetch(
        `${API}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: turns,
            generationConfig: {
              temperature: schema ? 0.1 : 0.3,
              maxOutputTokens: maxTokens,
              ...(quick &&
                !/gemini-[12]/.test(model) && { thinkingConfig: { thinkingLevel: "low" } }),
              ...(schema && { responseMimeType: "application/json", responseSchema: schema }),
            },
          }),
          signal: silence.signal,
        },
      );
    } catch (err) {
      if (silence.signal.aborted) throw err;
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
      alive();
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
}

export async function generate(
  turns: ChatTurn[],
  onText: (full: string) => void,
  signal?: AbortSignal,
  options: GenerateOptions = {},
): Promise<{ text: string; model: string }> {
  const { geminiKey, geminiModel } = settingsStore.get();
  if (!geminiKey) throw new GeminiError("Chybí Gemini API klíč.", false, true);

  let first: unknown;
  const chosen = geminiModel === DEFAULT_MODEL ? [] : [geminiModel];
  for (const model of new Set([...chosen, ...(options.models ?? FALLBACK_MODELS)])) {
    try {
      return { text: await streamModel(model, geminiKey, turns, onText, signal, options), model };
    } catch (err) {
      first ??= err;
      if (signal?.aborted || !(err instanceof GeminiError) || !err.retryModel) throw err;
    }
  }
  throw first;
}

/**
 * AI v JSONu občas nezdvojí zpětné lomítko LaTeXu: "\frac" by se pak přečetlo
 * jako znak nové stránky a "rac". Tady se taková lomítka opraví.
 */
export function parseJsonReply<T>(text: string): T {
  const latex =
    /\\\\|\\(?=(?:frac|bar|beta|bot|big|binom|boxed|neq|nabla|rightarrow|right|rho|text|times|tan|theta|tau|to|triangle|u[^0-9a-fA-F])|[^"\\/bfnrtu])/g;
  const fixed = text
    .replace(/^```(?:json)?\s*|\s*```$/g, "")
    .replace(latex, (m) => (m === "\\\\" ? m : "\\\\"));
  try {
    return JSON.parse(fixed) as T;
  } catch {
    throw new GeminiError("Odpověď Gemini přišla neúplná. Zkus to znovu.", false);
  }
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
    .filter(
      (n) =>
        /^gemini-/.test(n) &&
        !/tts|image|audio|live|embedding|robotics|computer|transcribe|omni|customtools/.test(n),
    )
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
