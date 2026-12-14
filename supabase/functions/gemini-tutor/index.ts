import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MODEL_CHAIN = [
  "gemini-flash-lite-latest",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-4-hydrogen",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-flash-latest",
  "gemini-3.7-flash",
  "gemini-3.8-flash",
  "gemini-pro-latest",
];

interface TutorRequest {
  action: "explain" | "check_canvas";
  subject?: string;
  question_text: string;
  options?: string[] | Record<string, string> | null;
  correct_answer?: string;
  user_answer?: string;
  explanation?: string;
  image_base64?: string;
}

function shouldFallbackModel(status: number, bodyText: string): boolean {
  if (status === 429 || status === 503 || status === 500 || status === 404) {
    return true;
  }
  const lower = bodyText.toLowerCase();
  return (
    lower.includes("quota") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("overloaded") ||
    lower.includes("not found")
  );
}

async function callGeminiWithFallback(
  apiKey: string,
  parts: Array<Record<string, unknown>>,
): Promise<{ text: string; model: string }> {
  let lastError = "Unknown Gemini error";

  for (const model of MODEL_CHAIN) {
    const endpoint =
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1500,
        },
      }),
    });

    if (res.ok) {
      const data = await res.json();
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p.text ?? "")
          .join("")
          .trim() ?? "";

      if (text) {
        return { text, model };
      }
      lastError = `Empty response from ${model}`;
      continue;
    }

    const errBody = await res.text();
    lastError = `${model} (${res.status}): ${errBody.slice(0, 300)}`;
    if (!shouldFallbackModel(res.status, errBody)) {
      throw new Error(lastError);
    }
  }

  throw new Error(`All Gemini models exhausted or failed. Last error: ${lastError}`);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    return new Response(
      JSON.stringify({ error: "GEMINI_API_KEY is not configured in Supabase Secrets." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  try {
    const payload: TutorRequest = await req.json();
    const { action, subject, question_text, options, correct_answer, user_answer, explanation, image_base64 } =
      payload;

    if (!question_text || !action) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: action and question_text." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const subjectLabel = subject === "cestina" ? "Český jazyk" : "Matematika";
    const parts: Array<Record<string, unknown>> = [];

    if (action === "explain") {
      const prompt = [
        `Jsi trpělivý a srozumitelný AI doučovatel pro přijímací zkoušky CERMAT na střední školy (předmět: ${subjectLabel}).`,
        `Vysvětli žákovi 9. třídy ZŠ česky, přehledně a krok za krokem, proč je správná odpověď taková, jaká je.`,
        `Matematické výrazy a zlomky zapisuj v LaTeXu pomocí $...$ (řádkově) nebo $$...$$ (samostatný řádek), aby se správně vykreslily v KaTeXu.`,
        "",
        `Zadání úlohy:\n${question_text}`,
        options ? `Možnosti:\n${JSON.stringify(options)}` : "",
        correct_answer ? `Správná odpověď podle klíče: ${correct_answer}` : "",
        user_answer ? `Odpověď žáka: ${user_answer}` : "",
        explanation ? `Stručný oficiální/interní postup: ${explanation}` : "",
        "",
        user_answer
          ? "Pokud žák odpověděl chybně, jemně mu vysvětli, v čem bývá nejčastější chyták, a ukaž správný postup krok za krokem."
          : "Ukaž jasný postup krok za krokem a na konci shrň výsledek.",
      ]
        .filter(Boolean)
        .join("\n");

      parts.push({ text: prompt });
    } else if (action === "check_canvas") {
      if (!image_base64) {
        return new Response(
          JSON.stringify({ error: "Missing image_base64 for check_canvas." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const cleanBase64 = image_base64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
      const prompt = [
        `Jsi laskavý a přesný AI učitel pro přijímací zkoušky CERMAT (předmět: ${subjectLabel}).`,
        `Na přiloženém obrázku je ručně psaný výpočet nebo poznámky žáka z Plochy na počítání.`,
        `Odpověz česky, stručně a přehledně ve dvou jasných bodech:`,
        `1. **Kde nastala chyba (nebo co už je správně):** Pečlivě přečti ručně psaný postup na obrázku a označ konkrétní krok či místo, kde žák udělal chybu (pokud postup vypadá prázdně nebo nečitelně, napiš mu, aby do Plochy na počítání zapsal první krok výpočtu).`,
        `2. **Jak ten krok správně opravit:** Ukaž přesnou opravu tohoto kroku a jak z něj dojít dál.`,
        `Matematiku zapisuj v LaTeXu ($...$ / $$...$$), aby se správně vykreslila v KaTeXu.`,
        "",
        `Zadání úlohy:\n${question_text}`,
        user_answer ? `Odpověď, kterou žák zadal do pole: ${user_answer}` : "",
        correct_answer ? `Správná odpověď podle klíče: ${correct_answer}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      parts.push({ text: prompt });
      parts.push({
        inline_data: {
          mime_type: "image/png",
          data: cleanBase64,
        },
      });
    } else {
      return new Response(JSON.stringify({ error: `Unsupported action: ${action}` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const result = await callGeminiWithFallback(apiKey, parts);
    return new Response(
      JSON.stringify({ reply: result.text, model_used: result.model }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
