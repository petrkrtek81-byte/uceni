import {
  AiError,
  readEvents,
  withSilence,
  type ChatTurn,
  type GenerateOptions,
  type Part,
  type Schema,
} from "./aiCore";

/** Služby, které mluví jako OpenAI: obrázky čtou, PDF ne. */
const SERVICES = {
  deepseek: {
    name: "DeepSeek",
    api: "https://api.deepseek.com",
    check: "/user/balance",
    noCredit: "Na DeepSeeku došel kredit. Dobij ho na platform.deepseek.com.",
    tooMany: "DeepSeek dostal moc dotazů. Zkus to za chvíli znovu.",
    // Jediný model DeepSeeku, který čte obrázky. Do limitu se počítá i přemýšlení.
    body: ({ quick, maxTokens = 8192 }: GenerateOptions) => ({
      model: "deepseek-flash",
      thinking: { type: "enabled" },
      reasoning_effort: quick ? "low" : "high",
      max_tokens: maxTokens + 32_000,
    }),
  },
  openrouter: {
    name: "OpenRouter",
    api: "https://openrouter.ai/api/v1",
    check: "/key",
    noCredit: "Dnešní limit OpenRouteru je vyčerpaný. Zkus to zítra, nebo zvol jinou AI.",
    tooMany: "Bezplatné modely OpenRouteru jsou teď vytížené. Zkus to za chvíli.",
    // Bezplatné modely, které čtou obrázky; další v pořadí je náhrada. V testech
    // radil česky a bez chyb Particle 1, ostatní často neodpovídaly.
    // Celý test kontroluje asi 3 minuty i s krátkým přemýšlením.
    body: ({ schema }: GenerateOptions) => ({
      models: ["particle-ai/particle-1:free", "nvidia/nemotron-3.5-super-vl:free", "openrouter/free"],
      reasoning: { effort: schema ? "low" : "medium" },
    }),
  },
};
export type CompatProvider = keyof typeof SERVICES;

type Content =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/** Převod PDF na obrázky se pamatuje, další nápověda posílá totéž znovu. */
const converted = new WeakMap<Part, Promise<Content[]>>();

async function pdfContent(base64: string): Promise<Content[]> {
  const { pdfPages } = await import("./pdf");
  const pages = await pdfPages(base64);
  return pages.flatMap((p, i): Content[] => [
    { type: "text", text: `Přiložené PDF, strana ${i + 1}. Text z ní:\n${p.text}` },
    { type: "image_url", image_url: { url: `data:image/jpeg;base64,${p.image}` } },
  ]);
}

async function toContent(part: Part): Promise<Content[]> {
  if (!part.inline_data) return [{ type: "text", text: part.text ?? "" }];
  const { mime_type, data } = part.inline_data;
  if (mime_type !== "application/pdf") {
    return [{ type: "image_url", image_url: { url: `data:${mime_type};base64,${data}` } }];
  }
  let job = converted.get(part);
  if (!job) {
    job = pdfContent(data);
    converted.set(part, job);
    job.catch(() => converted.delete(part));
  }
  return job;
}

async function toMessage(turn: ChatTurn) {
  if (turn.role === "model") {
    return { role: "assistant", content: turn.parts.map((p) => p.text ?? "").join("") };
  }
  return { role: "user", content: (await Promise.all(turn.parts.map(toContent))).flat() };
}

/** Tyhle služby schéma nehlídají, proto se tvar odpovědi popíše v zadání. */
function shape(s: Schema): string {
  if (s.properties) {
    const fields = Object.entries(s.properties).map(([k, v]) => `"${k}": ${shape(v)}`);
    return `{${fields.join(", ")}}${s.nullable ? " nebo null" : ""}`;
  }
  if (s.items) return `[${shape(s.items)}, …]`;
  if (s.enum) return s.enum.map((v) => `"${v}"`).join(" | ");
  return { INTEGER: "celé číslo", NUMBER: "číslo", BOOLEAN: "true | false" }[s.type] ?? '"text"';
}

/** Bezplatným modelům občas do češtiny proklouzne čínské slovo. */
const ONLY_CZECH = "Každé slovo odpovědi piš česky. Nikdy nepoužij čínské znaky.";

const jsonPrompt = (schema: object) =>
  `Odpověz jen jedním platným JSON objektem, bez dalšího textu. Vyplň všechna pole, v tomhle pořadí a přesně s těmito názvy:\n${shape(schema as Schema)}`;

function describeError(id: CompatProvider, status: number, body: string): AiError {
  const { name, noCredit, tooMany } = SERVICES[id];
  if (status === 401) return new AiError(`${name} klíč neplatí. Zkontroluj ho v Nastavení.`, false, true);
  if (status === 402 || (status === 429 && /per-day/.test(body))) return new AiError(noCredit, false);
  if (status === 429) return new AiError(tooMany, false);
  if (id === "openrouter" && status === 404) {
    return new AiError(
      "OpenRouter nenašel bezplatný model. V jeho nastavení soukromí (Privacy) povol bezplatné modely.",
      false,
    );
  }
  if (status >= 500) return new AiError(`${name} je teď přetížený. Zkus to znovu.`, true);
  let detail = "";
  try {
    detail = JSON.parse(body)?.error?.message ?? "";
  } catch {
    // tělo není JSON
  }
  return new AiError(`${name} vrátil chybu ${status}. ${detail}`.trim(), false);
}

const offline = (id: CompatProvider) =>
  new AiError(`Nejde se připojit k AI ${SERVICES[id].name}. Zkontroluj internet.`, false);

export async function generateCompat(
  id: CompatProvider,
  key: string,
  turns: ChatTurn[],
  onText: (full: string) => void,
  outer: AbortSignal | undefined,
  options: GenerateOptions,
): Promise<{ text: string; model: string }> {
  const { name, api, body } = SERVICES[id];
  const { system, schema } = options;
  const messages = [
    { role: "system", content: [system, ONLY_CZECH, schema && jsonPrompt(schema)].filter(Boolean).join("\n\n") },
    ...(await Promise.all(turns.map(toMessage))),
  ];
  outer?.throwIfAborted();

  const ask = async (signal: AbortSignal, alive: () => void) => {
    let res: Response;
    try {
      res = await fetch(`${api}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          ...body(options),
          messages,
          stream: true,
          ...(schema && { response_format: { type: "json_object" } }),
        }),
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw offline(id);
    }
    if (!res.ok || !res.body) throw describeError(id, res.status, await res.text());

    let full = "";
    let model = "";
    let finish = "";
    await readEvents(res.body, (data) => {
      alive();
      // Chyba může přijít i uprostřed odpovědi.
      if (data?.error) {
        throw describeError(id, Number(data.error.code) || 500, JSON.stringify(data));
      }
      model ||= data?.model ?? "";
      const choice = data?.choices?.[0];
      if (choice?.finish_reason) finish = choice.finish_reason;
      const chunk = choice?.delta?.content;
      if (chunk) {
        full += chunk;
        onText(full);
      }
    });
    if (finish === "content_filter") {
      throw new AiError(`${name} odmítl tenhle výřez zpracovat. Zkus označit jinou část.`, false);
    }
    if (!full.trim()) throw new AiError(`${name} nic neodpověděl. Zkus to znovu.`, false);
    return { text: full.trim(), model };
  };

  return withSilence(name, outer, async (signal, alive) => {
    try {
      return await ask(signal, alive);
    } catch (err) {
      // Bezplatné modely občas odpověď přeruší; napodruhé většinou projde.
      if (signal.aborted || !(err instanceof AiError) || !err.retryModel) throw err;
      alive();
      return ask(signal, alive);
    }
  });
}

/** Ověří klíč; vrací false, když je platný, ale chybí na něm kredit. */
export async function checkCompatKey(id: CompatProvider, key: string): Promise<boolean> {
  const { api, check } = SERVICES[id];
  let res: Response;
  try {
    res = await fetch(api + check, { headers: { Authorization: `Bearer ${key}` } });
  } catch {
    throw offline(id);
  }
  if (!res.ok) throw describeError(id, res.status, await res.text());
  return (await res.json())?.is_available !== false;
}
