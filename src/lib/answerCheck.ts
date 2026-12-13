import type { Question } from "../types";

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\u2212/g, "-")
    .replace(/×/g, "*")
    .replace(/:/g, "/")
    .replace(/,/g, ".")
    .replace(/\s+/g, " ")
    .replace(/\s*([+\-*/^=])\s*/g, "$1")
    .replace(/²/g, "2")
    .replace(/³/g, "3");
}

function stripUnits(value: string): string {
  return value
    .replace(/\s*(cm2|cm3|m2|m3|dm2|dm3|mm2|mm3|km2|cm|dm|mm|km|m|kg|g|l|ml|hl|kč|hod|min|s|%)\s*$/i, "")
    .trim();
}

function tryParseFractionOrNumber(value: string): number | null {
  const cleaned = value.trim().replace(/,/g, ".");
  const fracMatch = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)$/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return num / den;
    }
  }
  const asNum = Number(cleaned);
  return Number.isFinite(asNum) && cleaned !== "" ? asNum : null;
}

export function extractOptionKey(optionText: string): string {
  const match = optionText.trim().match(/^([A-F])\s*[).:\-]/i);
  if (match) return match[1].toUpperCase();
  return optionText.trim();
}

export function isAnswerCorrect(question: Question, rawUserAnswer: string): boolean {
  const userTrimmed = rawUserAnswer.trim();
  if (!userTrimmed) return false;

  if (question.answer_type === "abcd") {
    const userKey = extractOptionKey(userTrimmed).toUpperCase();
    const correctKey = extractOptionKey(question.correct_answer).toUpperCase();
    if (userKey === correctKey) return true;
    return question.accepted_variants.some(
      (v) => extractOptionKey(v).toUpperCase() === userKey,
    );
  }

  if (question.answer_type === "ano_ne") {
    return normalizeText(userTrimmed) === normalizeText(question.correct_answer);
  }

  const candidates = [question.correct_answer, ...(question.accepted_variants || [])];
  const normUser = normalizeText(userTrimmed);
  const normUserNoUnit = stripUnits(normUser);
  const numUser = tryParseFractionOrNumber(normUserNoUnit);

  for (const candidate of candidates) {
    const normCand = normalizeText(String(candidate));
    if (normUser === normCand) return true;

    const normCandNoUnit = stripUnits(normCand);
    if (normUserNoUnit && normUserNoUnit === normCandNoUnit) return true;

    if (numUser !== null) {
      const numCand = tryParseFractionOrNumber(normCandNoUnit);
      if (numCand !== null && Math.abs(numUser - numCand) < 1e-6) {
        return true;
      }
    }
  }

  return false;
}
