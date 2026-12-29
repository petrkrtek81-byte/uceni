/** Společný základ pro všechny AI. Tvar zpráv je podle Gemini. */

export interface Part {
  text?: string;
  inline_data?: { mime_type: string; data: string };
}

export interface ChatTurn {
  role: "user" | "model";
  parts: Part[];
}

/** Schéma odpovědi ve tvaru, který bere Gemini. */
export interface Schema {
  type: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: string[];
  nullable?: boolean;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly retryModel: boolean,
    readonly needsKey = false,
  ) {
    super(message);
  }
}

export interface GenerateOptions {
  system?: string;
  /** Schéma odpovědi; AI pak vrátí jen JSON. */
  schema?: object;
  maxTokens?: number;
  /** Kratší přemýšlení; u starších modelů, které ho neznají, se vynechá. */
  quick?: boolean;
  /** Pořadí modelů Gemini místo výchozího; vlastní volba z Nastavení má přednost. */
  models?: string[];
}

/** Přetížený model umí mlčet i několik minut; po téhle době se to vzdá. */
const SILENCE_MS = 75_000;

/** Pustí požadavek a zruší ho, když se AI odmlčí. `alive` odpočet vrátí na začátek. */
export async function withSilence<T>(
  name: string,
  signal: AbortSignal | undefined,
  request: (signal: AbortSignal, alive: () => void) => Promise<T>,
  limit = SILENCE_MS,
): Promise<T> {
  const silence = new AbortController();
  const stop = () => silence.abort();
  let timer = window.setTimeout(stop, limit);
  const alive = () => {
    clearTimeout(timer);
    timer = window.setTimeout(stop, limit);
  };
  signal?.addEventListener("abort", stop);
  if (signal?.aborted) stop();
  try {
    return await request(silence.signal, alive);
  } catch (err) {
    if (silence.signal.aborted && !signal?.aborted) {
      throw new AiError(`${name} je teď přetížené. Zkus to za chvíli znovu.`, true);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/** Čte proud událostí a předává JSON z řádků `data:`. */
export async function readEvents(
  body: ReadableStream<Uint8Array>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onData: (data: any) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = done ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      let data;
      try {
        data = JSON.parse(line.slice(5));
      } catch {
        continue; // [DONE] nebo neúplný řádek
      }
      onData(data);
    }
    if (done) return;
  }
}
