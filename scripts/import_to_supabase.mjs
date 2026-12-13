import fs from "node:fs";
import path from "node:path";

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const JSON_PATH =
  process.env.CERMAT_JSON_PATH ||
  path.join(process.env.USERPROFILE || "", "Desktop", "CERMAT_testy", "cermat_questions.json");

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error("Chybí VITE_SUPABASE_URL nebo SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

function slugify(input) {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function supabaseRest(table, method, body, onConflict) {
  const url = new URL(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}`);
  if (onConflict) url.searchParams.set("on_conflict", onConflict);

  const res = await fetch(url, {
    method,
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase ${table} ${res.status}: ${errText}`);
  }
  return res.json();
}

async function main() {
  if (!fs.existsSync(JSON_PATH)) {
    console.error(`Soubor nenalezen: ${JSON_PATH}`);
    process.exit(1);
  }

  const rawQuestions = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    console.error("cermat_questions.json je prázdný.");
    process.exit(1);
  }

  // Build unique exam missions (by subject + source_year) and topic missions (by subject + topic_tag)
  const examMap = new Map();
  const topicMap = new Map();

  for (const q of rawQuestions) {
    const subject = q.subject === "cestina" ? "cestina" : "matematika";
    const sourceYear = (q.source_year || "Neznámý test").trim();
    const topicTag = (q.topic_tag || "Obecné procvičování").trim();

    const examSlug = `${subject}-exam-${slugify(sourceYear)}`;
    if (!examMap.has(examSlug)) {
      examMap.set(examSlug, {
        slug: examSlug,
        subject,
        title: sourceYear,
        description: `Kompletní testové zadání (${subject === "matematika" ? "Matematika" : "Český jazyk"})`,
        mission_type: "exam",
        order_index: examMap.size + 1,
      });
    }

    const topicSlug = `${subject}-topic-${slugify(topicTag)}`;
    if (!topicMap.has(topicSlug)) {
      topicMap.set(topicSlug, {
        slug: topicSlug,
        subject,
        title: topicTag,
        description: `Tematické procvičování: ${topicTag}`,
        mission_type: "topic",
        order_index: 100 + topicMap.size + 1,
      });
    }
  }

  const allMissions = [...examMap.values(), ...topicMap.values()];
  console.log(`Nahrávám ${allMissions.length} misí (${examMap.size} testů, ${topicMap.size} témat)...`);
  const insertedMissions = await supabaseRest("missions", "POST", allMissions, "slug");

  const missionIdBySlug = new Map();
  for (const m of insertedMissions) {
    missionIdBySlug.set(m.slug, m.id);
  }

  const rows = rawQuestions.map((q, idx) => {
    const subject = q.subject === "cestina" ? "cestina" : "matematika";
    const sourceYear = (q.source_year || "Neznámý test").trim();
    const topicTag = (q.topic_tag || "Obecné procvičování").trim();
    const examSlug = `${subject}-exam-${slugify(sourceYear)}`;
    const rawNum = Number(q.question_number);
    const qNum = Number.isFinite(rawNum) ? Math.trunc(rawNum) : idx + 1;
    const answerType = ["input", "abcd", "ano_ne"].includes(q.answer_type) ? q.answer_type : "input";

    const externalKey = `${subject}::${sourceYear}::${qNum}::${idx}::${(q.question_text || "").slice(0, 40)}`;
    return {
      external_key: externalKey,
      mission_id: missionIdBySlug.get(examSlug) || null,
      subject,
      topic_tag: topicTag,
      source_year: sourceYear,
      question_number: qNum,
      question_text: String(q.question_text || ""),
      diagram_svg: typeof q.diagram_svg === "string" ? q.diagram_svg : null,
      image_url: typeof q.image_url === "string" ? q.image_url : null,
      answer_type: answerType,
      options: q.options ?? null,
      correct_answer: String(q.correct_answer ?? ""),
      accepted_variants: Array.isArray(q.accepted_variants) ? q.accepted_variants.map(String) : [],
      explanation: String(q.explanation || ""),
    };
  });

  const BATCH_SIZE = 50;
  let uploaded = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    await supabaseRest("questions", "POST", batch, "external_key");
    uploaded += batch.length;
    console.log(`Nahráno ${uploaded}/${rows.length} otázek...`);
  }

  console.log("Import do Supabase úspěšně dokončen.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
