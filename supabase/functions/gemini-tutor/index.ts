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

const SYSTEM_INSTRUCTION = `Jsi stručný spolužák-doučovatel na CERMAT přijímačky.
Dodržuj přísně tato pravidla:
- Žádné dlouhé odstavce ani slohovky. Maximálně 2 až 4 krátké odrážky nebo 3 krátké věty.
- Žádné zbytečné úvody, pochvaly a fráze typu „To je skvělý pokus!“, „Pojďme se na to společně podívat...“ nebo „Nevadí, příště to vyjde.“ Začni rovnou věcně.
- Mluv jednoduše a polopaticky, jako bys to rychle vysvětloval spolužákovi o přestávce – žádné složité učebnicové definice.
- Matematické výrazy a zlomky zapisuj v LaTeXu pomocí $...$ nebo $$...$$.`;

interface MistakeSample {
  topic_tag?: string;
  question_text?: string;
  user_answer?: string;
  correct_answer?: string;
}

interface TutorRequest {
  action: "explain" | "check_canvas" | "analyze_mistakes";
  subject?: string;
  question_text?: string;
  options?: string[] | Record<string, string> | null;
  correct_answer?: string;
  user_answer?: string;
  explanation?: string;
  image_base64?: string;
  mistakes?: MistakeSample[];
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
        systemInstruction: {
          parts: [{ text: SYSTEM_INSTRUCTION }],
        },
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 600,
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
    const {
      action,
      subject,
      question_text,
      options,
      correct_answer,
      user_answer,
      explanation,
      image_base64,
      mistakes,
    } = payload;

    if (!action) {
      return new Response(
        JSON.stringify({ error: "Missing required field: action." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const subjectLabel = subject === "cestina" ? "Český jazyk" : "Matematika";
    const parts: Array<Record<string, unknown>> = [];

    if (action === "explain") {
      if (!question_text) {
        return new Response(
          JSON.stringify({ error: "Missing required field: question_text." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const prompt = [
        `Předmět: ${subjectLabel}.`,
        `Napiš rychlý postup v maximálně 3 krátkých bodech/výpočtech až k výsledku.`,
        `Začni rovnou prvním krokem, bez úvodních vět.`,
        "",
        `Zadání:\n${question_text}`,
        options ? `Možnosti: ${JSON.stringify(options)}` : "",
        correct_answer ? `Správná odpověď: ${correct_answer}` : "",
        user_answer ? `Chybná odpověď žáka: ${user_answer}` : "",
        explanation ? `Podklad k postupu: ${explanation}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      parts.push({ text: prompt });
    } else if (action === "check_canvas") {
      if (!question_text || !image_base64) {
        return new Response(
          JSON.stringify({ error: "Missing question_text or image_base64 for check_canvas." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const cleanBase64 = image_base64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
      const prompt = [
        `Předmět: ${subjectLabel}.`,
        `Zkontroluj ručně psaný postup na obrázku a odpověz přesně v této struktuře:`,
        `1. **Kde je chyba:** Jedna krátká věta, co je v postupu špatně (pokud je plátno prázdné nebo nečitelné, napiš v jedné větě, co zapsat jako první krok).`,
        `2. **Jak na to:** Jedna až dvě krátké odrážky se správným krokem.`,
        "",
        `Zadání:\n${question_text}`,
        user_answer ? `Zadaná odpověď: ${user_answer}` : "",
        correct_answer ? `Správný výsledek: ${correct_answer}` : "",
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
    } else if (action === "analyze_mistakes") {
      const mistakesText =
        Array.isArray(mistakes) && mistakes.length > 0
          ? mistakes
              .slice(0, 10)
              .map(
                (m, i) =>
                  `${i + 1}. [${m.topic_tag || "Téma"}] ${m.question_text || ""} | Žák: ${m.user_answer || "?"} | Správně: ${m.correct_answer || "?"}`,
              )
              .join("\n")
          : question_text || "";

      if (!mistakesText) {
        return new Response(
          JSON.stringify({ error: "Missing mistakes or question_text for analyze_mistakes." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const prompt = [
        `Předmět: ${subjectLabel}.`,
        `Z těchto chyb vypíchni nejčastější typ chyby a jak se jí vyhnout.`,
        `Odpověz jen ve 2 až 4 krátkých odrážkách, bez úvodu:`,
        "",
        mistakesText,
      ].join("\n");

      parts.push({ text: prompt });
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
