import fs from "node:fs";
import path from "node:path";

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

function shouldFallback(status, body) {
  if ([404, 429, 500, 503].includes(status)) return true;
  const lower = body.toLowerCase();
  return (
    lower.includes("quota") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("overloaded") ||
    lower.includes("high demand") ||
    lower.includes("not found")
  );
}

function formatSourceYear(filename) {
  const stem = path.parse(filename).name;
  const yearMatch = stem.match(/(20\d{2})/);
  const year = yearMatch ? yearMatch[1] : "Neznámý ročník";
  const lower = stem.toLowerCase();
  let term = "řádný termín";
  if (lower.includes("ilustrac")) {
    term = "ilustrační test";
  } else if (lower.includes("nanecisto")) {
    term = "přijímačky nanečisto";
  } else if (lower.includes("nahrad")) {
    const m = lower.match(/(\d)_nahrad/);
    term = m ? `${m[1]}. náhradní termín` : "náhradní termín";
  } else {
    const m = lower.match(/20\d{2}[_-](\d)/);
    if (m) term = `${m[1]}. termín`;
  }
  return `CERMAT ${year} – ${term}`;
}

function buildPrompt(zadaniName, klicName, subject, sourceYear) {
  return `Jsi expert na české přijímací zkoušky CERMAT (4leté obory středních škol).
Dostáváš dvě PDF přílohy ze stejného testu:
1. Testové zadání (${zadaniName})
2. Klíč správných odpovědí (${klicName})

Úkol: Převeď VŠECHNY úlohy z tohoto testu do čistého JSON pole objektů.
Pravidla:
- "subject": musí být přesně "${subject}".
- "topic_tag": konkrétní české podtéma (např. "Obsahy a obvody složených obrazců", "Lineární rovnice", "Procenta", "Slovní úlohy", "Pravopis", "Větná skladba", "Porozumění textu", "Tvarosloví").
- "source_year": "${sourceYear}".
- "question_number": pořadové číslo úlohy (celé číslo 1, 2, 3...). Podúlohy (např. 4.1, 4.2 nebo jednotlivá tvrzení ANO/NE) rozděl na samostatné položky tak, aby každá měla jednu jasnou odpověď.
- "question_text": přesné a kompletní zadání úlohy (včetně výchozího textu u češtiny, aby šla úloha řešit samostatně). Matematické výrazy a zlomky zapiš v LaTeXu pro KaTeX ($...$ nebo $$...$$).
- "diagram_svg": pokud úloha obsahuje geometrický nákres, graf nebo schéma nutné k řešení, vytvoř čistý inline <svg viewBox="0 0 360 240" xmlns="http://www.w3.org/2000/svg">...</svg> nákres podle PDF s popisky bodů, délek a úhlů. Jinak null.
- "answer_type": "input" | "abcd" | "ano_ne".
- "options": pro "abcd" pole možností např. ["A) 12", "B) 15", "C) 18", "D) 24"], pro "ano_ne" ["ANO", "NE"], pro "input" null.
- "correct_answer": přesná správná odpověď podle klíče (u "abcd" písmeno např. "B", u "ano_ne" "ANO" nebo "NE", u "input" hlavní tvar).
- "accepted_variants": pole přijatelných variant zápisu (např. ["40", "40 cm2", "40 cm²", "40,0"] nebo ["B", "b"]).
- "explanation": stručný postup řešení krok za krokem v češtině (matematiku v $...$).

Vrať POUZE validní JSON pole objektů.`;
}

async function callGeminiWithFallback(apiKey, zadaniPath, klicPath, subject, state) {
  const zadaniB64 = fs.readFileSync(zadaniPath).toString("base64");
  const klicB64 = fs.readFileSync(klicPath).toString("base64");
  const sourceYear = formatSourceYear(path.basename(zadaniPath));
  const prompt = buildPrompt(path.basename(zadaniPath), path.basename(klicPath), subject, sourceYear);

  const body = JSON.stringify({
    contents: [
      {
        role: "user",
        parts: [
          { text: prompt },
          { inline_data: { mime_type: "application/pdf", data: zadaniB64 } },
          { inline_data: { mime_type: "application/pdf", data: klicB64 } },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.15,
    },
  });

  let localIdx = state.modelIdx;
  let attempts = 0;
  const maxAttempts = MODEL_CHAIN.length * 2;
  while (attempts < maxAttempts) {
    attempts += 1;
    const model = MODEL_CHAIN[localIdx % MODEL_CHAIN.length];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body,
        signal: AbortSignal.timeout(120_000),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.log(`  [!] ${model} HTTP ${res.status}: ${errText.slice(0, 200).replace(/\n/g, " ")}`);
        if (shouldFallback(res.status, errText)) {
          if (res.status === 404 || /per.?day|daily|resource_exhausted/i.test(errText)) {
            state.modelIdx = Math.min(MODEL_CHAIN.length - 1, Math.max(state.modelIdx, (localIdx % MODEL_CHAIN.length) + 1));
          }
          localIdx += 1;
          const delay = localIdx % MODEL_CHAIN.length === 0 ? 12000 : 1500;
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        throw new Error(`${model} HTTP ${res.status}: ${errText}`);
      }

      const json = await res.json();
      let text = (json?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();
      text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed) || parsed.length < 15) {
        throw new Error(`Incomplete parse (${Array.isArray(parsed) ? parsed.length : 0} items)`);
      }
      return { questions: parsed, modelUsed: model };
    } catch (err) {
      console.log(`  [!] Chyba (${model}): ${err.message}`);
      if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(err.message)) {
        throw err;
      }
      localIdx += 1;
      const delay = localIdx % MODEL_CHAIN.length === 0 ? 12000 : 1500;
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  throw new Error("Všechny modely Gemini selhaly nebo vyčerpaly kvótu.");
}

function findPairs(folder, subject) {
  if (!fs.existsSync(folder)) return [];
  const files = fs.readdirSync(folder).filter((f) => f.endsWith(".pdf")).sort();
  const map = new Map();
  for (const f of files) {
    if (f.endsWith("_zadani.pdf")) {
      const key = f.slice(0, -"_zadani.pdf".length);
      const entry = map.get(key) || {};
      entry.zadani = path.join(folder, f);
      map.set(key, entry);
    } else if (f.endsWith("_klic.pdf")) {
      const key = f.slice(0, -"_klic.pdf".length);
      const entry = map.get(key) || {};
      entry.klic = path.join(folder, f);
      map.set(key, entry);
    }
  }
  const pairs = [];
  for (const [key, entry] of [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    if (entry.zadani && entry.klic) {
      pairs.push({ zadani: entry.zadani, klic: entry.klic, subject, key });
    } else {
      console.log(`  [!] Neúplná dvojice v ${folder}: ${key}`);
    }
  }
  return pairs;
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("Chybí GEMINI_API_KEY.");
    process.exit(1);
  }
  const baseDir =
    process.env.CERMAT_DIR || path.join(process.env.USERPROFILE || "", "Desktop", "CERMAT_testy");
  const outputPath = path.join(baseDir, "cermat_questions.json");

  let existing = [];
  const done = new Set();
  if (fs.existsSync(outputPath)) {
    existing = JSON.parse(fs.readFileSync(outputPath, "utf8"));
    for (const q of existing) {
      if (q._pair_id) done.add(q._pair_id);
    }
  }

  const allPairs = [
    ...findPairs(path.join(baseDir, "Matematika"), "matematika"),
    ...findPairs(path.join(baseDir, "Cestina"), "cestina"),
  ];

  const limitArgIdx = process.argv.indexOf("--limit");
  const limit = limitArgIdx !== -1 ? Number(process.argv[limitArgIdx + 1]) : Infinity;

  const concArgIdx = process.argv.indexOf("--concurrency");
  const concurrency = concArgIdx !== -1 ? Math.max(1, Number(process.argv[concArgIdx + 1])) : 3;

  const pending = allPairs
    .filter((p) => !done.has(`${p.subject}:${path.basename(p.zadani)}`))
    .slice(0, limit);

  console.log(
    `Nalezeno ${allPairs.length} dvojic PDF (hotovo: ${done.size}, ke zpracování: ${pending.length}, souběžně: ${concurrency}).`,
  );

  const state = { modelIdx: 0 };
  let cursor = 0;
  let failed = 0;

  async function worker() {
    while (cursor < pending.length) {
      const idx = cursor++;
      const pair = pending[idx];
      const pairId = `${pair.subject}:${path.basename(pair.zadani)}`;
      if (state.modelIdx >= MODEL_CHAIN.length) break;

      console.log(`[PARSE ${idx + 1}/${pending.length}] ${pairId} (model: ${MODEL_CHAIN[state.modelIdx]})`);
      try {
        const { questions, modelUsed } = await callGeminiWithFallback(
          apiKey,
          pair.zadani,
          pair.klic,
          pair.subject,
          state,
        );
        for (const q of questions) {
          q._pair_id = pairId;
        }
        existing.push(...questions);
        fs.writeFileSync(outputPath, JSON.stringify(existing, null, 2), "utf8");
        console.log(`  -> [${modelUsed}] ${pairId}: +${questions.length} úloh (celkem ${existing.length})`);
      } catch (err) {
        failed += 1;
        console.error(`  [FAIL] ${pairId}: ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  console.log(`Zpracování dokončeno. Celkem úloh: ${existing.length}, selhalo dvojic: ${failed}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
