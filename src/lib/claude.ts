import type Anthropic from "@anthropic-ai/sdk";
import { AiError, withSilence, type ChatTurn, type GenerateOptions, type Part, type Schema } from "./aiCore";

const MODEL = "claude-opus-5-6";
/** Claude při přemýšlení nic neposílá, proto má na ticho víc času. */
const SILENCE_MS = 300_000;

/** Knihovna se stáhne, až když si někdo Claude opravdu zvolí. */
async function connect(key: string) {
  const { default: Sdk } = await import("@anthropic-ai/sdk");
  // Klíč patří člověku, který ho do svého prohlížeče sám vložil.
  return { Sdk, client: new Sdk({ apiKey: key, dangerouslyAllowBrowser: true }) };
}

function toBlock(part: Part): Anthropic.Beta.BetaContentBlockParam {
  if (!part.inline_data) return { type: "text", text: part.text ?? "" };
  const { mime_type, data } = part.inline_data;
  if (mime_type === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  }
  return {
    type: "image",
    source: { type: "base64", media_type: mime_type as "image/jpeg" | "image/png", data },
  };
}

/** Schéma ve tvaru Gemini převede na JSON Schema. */
function toJsonSchema(s: Schema): Record<string, unknown> {
  if (s.nullable) return { anyOf: [toJsonSchema({ ...s, nullable: false }), { type: "null" }] };
  if (s.properties) {
    return {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]),
      ),
      required: s.required ?? [],
      additionalProperties: false,
    };
  }
  if (s.items) return { type: "array", items: toJsonSchema(s.items) };
  return { type: s.type.toLowerCase(), ...(s.enum && { enum: s.enum }) };
}

function describe(Sdk: typeof Anthropic, err: unknown): unknown {
  if (err instanceof Sdk.AuthenticationError) {
    return new AiError("Claude klíč neplatí. Zkontroluj ho v Nastavení.", false, true);
  }
  if (err instanceof Sdk.PermissionDeniedError) {
    return new AiError("Tenhle Claude klíč nemá povolený přístup.", false, true);
  }
  if (err instanceof Sdk.RateLimitError) {
    return new AiError("Claude dostal moc dotazů. Zkus to za chvíli znovu.", false);
  }
  if (err instanceof Sdk.APIConnectionError) {
    return new AiError("Nejde se připojit ke Claude. Zkontroluj internet.", false);
  }
  if (err instanceof Sdk.InternalServerError) {
    return new AiError("Claude je teď přetížený. Zkus to znovu.", false);
  }
  if (err instanceof Sdk.APIError) {
    const body = err.error as { error?: { type?: string; message?: string } } | undefined;
    if (err.status === 402 || body?.error?.type === "billing_error") {
      return new AiError("Na Claude účtu došel kredit. Dobij ho na platform.claude.com.", false);
    }
    return new AiError(`Claude vrátil chybu. ${body?.error?.message ?? ""}`.trim(), false);
  }
  return err;
}

export async function generateClaude(
  key: string,
  turns: ChatTurn[],
  onText: (full: string) => void,
  outer: AbortSignal | undefined,
  { system, schema, maxTokens = 8192 }: GenerateOptions,
): Promise<{ text: string; model: string }> {
  const { Sdk, client } = await connect(key);
  return withSilence(
    "Claude",
    outer,
    async (signal, alive) => {
      try {
        let full = "";
        const stream = client.beta.messages.stream(
          {
            model: MODEL,
            // Do limitu se počítá i přemýšlení.
            max_tokens: maxTokens + 32_000,
            system,
            messages: turns.map((t) => ({
              role: t.role === "model" ? ("assistant" as const) : ("user" as const),
              content: t.parts.map(toBlock),
            })),
            output_config: {
              effort: "medium",
              ...(schema && {
                format: { type: "json_schema" as const, schema: toJsonSchema(schema as Schema) },
              }),
            },
            // Když model otázku odmítne omylem, odpoví na ni jiný.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          },
          { signal },
        );
        for await (const event of stream) {
          alive();
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            full += event.delta.text;
            onText(full);
          }
        }
        const { stop_reason, model } = await stream.finalMessage();
        if (stop_reason === "refusal") {
          throw new AiError("Claude odmítl tenhle výřez zpracovat. Zkus označit jinou část.", false);
        }
        if ((stop_reason as string) === "schema_enforcement_failed" || !full.trim()) {
          throw new AiError("Odpověď Claude přišla neúplná. Zkus to znovu.", false);
        }
        return { text: full.trim(), model };
      } catch (err) {
        if (signal.aborted) throw err;
        throw describe(Sdk, err);
      }
    },
    SILENCE_MS,
  );
}

export async function checkClaudeKey(key: string) {
  const { Sdk, client } = await connect(key);
  try {
    await client.models.retrieve(MODEL);
  } catch (err) {
    throw describe(Sdk, err);
  }
}
