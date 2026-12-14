import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  HelpCircle,
  Loader2,
  PenTool,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { buildAdaptiveBatch, insertRetryInQueue } from "../lib/adaptive";
import { extractOptionKey, isAnswerCorrect } from "../lib/answerCheck";
import { callGeminiTutor } from "../lib/supabase";
import type {
  AdaptiveBucket,
  AdaptiveItem,
  Mission,
  ProgressEntry,
  ProgressStatus,
  Question,
  Subject,
  SubjectFilter,
  TopicStat,
} from "../types";
import { MathText } from "./MathText";
import { ScratchpadCanvas, type Stroke } from "./ScratchpadCanvas";

interface TrainerPageProps {
  mode: "adaptive" | "mission" | "mistakes";
  missions: Mission[];
  questions: Question[];
  progressMap: Record<string, ProgressEntry>;
  topicStatsMap: Record<string, TopicStat>;
  onSaveProgress: (
    question: Question,
    status: ProgressStatus,
    userAnswer: string | null,
  ) => Promise<void>;
}

const MATH_SYMBOLS = ["-", "×", ":", ",", "/", "^"];

const BUCKET_LABELS: Record<AdaptiveBucket, { label: string; style: string }> = {
  weak: { label: "Slabší téma", style: "bg-rose-50 text-rose-700 border-rose-200" },
  new: { label: "Nové téma", style: "bg-sky-50 text-sky-700 border-sky-200" },
  review: { label: "Opakování", style: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  retry: { label: "Znovu k opravě", style: "bg-amber-50 text-amber-700 border-amber-200" },
};

export const TrainerPage: React.FC<TrainerPageProps> = ({
  mode,
  missions,
  questions,
  progressMap,
  topicStatsMap,
  onSaveProgress,
}) => {
  const { missionId, subject, subjectFilter } = useParams<{
    missionId?: string;
    subject?: Subject;
    subjectFilter?: SubjectFilter;
  }>();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activeSubjectFilter: SubjectFilter =
    subjectFilter === "matematika" || subjectFilter === "cestina" || subjectFilter === "oboje"
      ? subjectFilter
      : "oboje";

  const mission = useMemo(
    () => (mode === "mission" ? missions.find((m) => m.id === missionId) ?? null : null),
    [mode, missions, missionId],
  );

  // Freeze mistake question IDs when entering mistake repair mode
  const [mistakeIdsSnapshot] = useState<string[]>(() => {
    if (mode !== "mistakes") return [];
    return questions
      .filter((q) => (!subject || q.subject === subject) && progressMap[q.id]?.status === "wrong")
      .map((q) => q.id);
  });

  // Adaptive session queue state (15-question rounds that extend seamlessly)
  const [adaptiveQueue, setAdaptiveQueue] = useState<AdaptiveItem[]>([]);
  const [adaptiveRoundResults, setAdaptiveRoundResults] = useState<Record<number, "correct" | "wrong">>({});
  const [adaptiveSolvedTotal, setAdaptiveSolvedTotal] = useState(0);
  const recentAdaptiveIdsRef = useRef<Set<string>>(new Set());

  // Initialize adaptive queue once questions are loaded
  useEffect(() => {
    if (mode !== "adaptive" || questions.length === 0 || adaptiveQueue.length > 0) return;
    const batch = buildAdaptiveBatch({
      questions,
      progressMap,
      topicStatsMap,
      subjectFilter: activeSubjectFilter,
      batchSize: 15,
    });
    for (const item of batch) {
      recentAdaptiveIdsRef.current.add(item.question.id);
    }
    setAdaptiveQueue(batch);
  }, [mode, questions, adaptiveQueue.length, progressMap, topicStatsMap, activeSubjectFilter]);

  const staticQuestions = useMemo(() => {
    if (mode === "adaptive") return [];
    if (mode === "mistakes") {
      const idSet = new Set(mistakeIdsSnapshot);
      return questions.filter((q) => idSet.has(q.id));
    }
    if (!mission) return [];
    const list =
      mission.mission_type === "topic"
        ? questions.filter((q) => q.subject === mission.subject && q.topic_tag === mission.title)
        : questions.filter(
            (q) =>
              q.subject === mission.subject &&
              (q.mission_id === mission.id || q.source_year === mission.title),
          );
    return [...list].sort((a, b) => {
      const yearCmp = a.source_year.localeCompare(b.source_year, "cs");
      if (yearCmp !== 0) return yearCmp;
      return (a.question_number ?? 999) - (b.question_number ?? 999);
    });
  }, [mode, mission, questions, mistakeIdsSnapshot]);

  const sessionLength = mode === "adaptive" ? adaptiveQueue.length : staticQuestions.length;

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answerValue, setAnswerValue] = useState("");
  const [evaluation, setEvaluation] = useState<"idle" | "correct" | "wrong">("idle");
  const [showCorrectAnswer, setShowCorrectAnswer] = useState(false);
  const [showFormatHelp, setShowFormatHelp] = useState(false);
  const [showCanvas, setShowCanvas] = useState(false);
  const [canvasByQuestion, setCanvasByQuestion] = useState<Record<string, Stroke[]>>({});

  const [aiExplainLoading, setAiExplainLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiExplainError, setAiExplainError] = useState<string | null>(null);

  const currentAdaptiveItem = mode === "adaptive" ? adaptiveQueue[currentIndex] ?? null : null;
  const currentQuestion =
    mode === "adaptive"
      ? currentAdaptiveItem?.question ?? null
      : staticQuestions[currentIndex] ?? null;

  useEffect(() => {
    setAnswerValue("");
    setEvaluation("idle");
    setShowCorrectAnswer(false);
    setAiExplanation(null);
    setAiExplainError(null);
    if (currentQuestion?.answer_type === "input") {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [currentQuestion?.id, currentIndex]);

  const insertSymbol = (sym: string) => {
    const el = inputRef.current;
    if (!el) {
      setAnswerValue((prev) => prev + sym);
      return;
    }
    const start = el.selectionStart ?? answerValue.length;
    const end = el.selectionEnd ?? answerValue.length;
    const next = answerValue.slice(0, start) + sym + answerValue.slice(end);
    setAnswerValue(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + sym.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleCheck = useCallback(
    async (overrideAnswer?: string) => {
      if (!currentQuestion || evaluation !== "idle") return;
      const raw = overrideAnswer ?? answerValue;
      if (!raw.trim()) return;

      const correct = isAnswerCorrect(currentQuestion, raw);
      const status: ProgressStatus = correct ? "correct" : "wrong";
      setEvaluation(status);

      if (mode === "adaptive") {
        setAdaptiveSolvedTotal((n) => n + 1);
        setAdaptiveRoundResults((prev) => ({ ...prev, [currentIndex]: status }));
        if (!correct) {
          setAdaptiveQueue((prev) => insertRetryInQueue(prev, currentIndex, currentQuestion));
        }
      }

      await onSaveProgress(currentQuestion, status, raw.trim());
    },
    [currentQuestion, evaluation, answerValue, mode, currentIndex, onSaveProgress],
  );

  const handleRetry = () => {
    setEvaluation("idle");
    setShowCorrectAnswer(false);
    setAnswerValue("");
    if (currentQuestion?.answer_type === "input") {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const handleNext = useCallback(() => {
    if (currentIndex < sessionLength - 1) {
      setCurrentIndex((i) => i + 1);
      return;
    }

    if (mode === "adaptive") {
      // Seamlessly generate next adaptive 15-question round using updated stats
      if (recentAdaptiveIdsRef.current.size > Math.max(40, questions.length * 0.6)) {
        recentAdaptiveIdsRef.current.clear();
      }
      const nextBatch = buildAdaptiveBatch({
        questions,
        progressMap,
        topicStatsMap,
        subjectFilter: activeSubjectFilter,
        batchSize: 15,
        excludeLastId: currentQuestion?.id ?? null,
        recentIds: recentAdaptiveIdsRef.current,
      });
      for (const item of nextBatch) {
        recentAdaptiveIdsRef.current.add(item.question.id);
      }
      setAdaptiveQueue(nextBatch);
      setAdaptiveRoundResults({});
      setCurrentIndex(0);
      return;
    }

    navigate("/");
  }, [
    currentIndex,
    sessionLength,
    mode,
    questions,
    progressMap,
    topicStatsMap,
    activeSubjectFilter,
    currentQuestion?.id,
    navigate,
  ]);

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex((i) => i - 1);
    }
  };

  // Global Enter key handler for frictionless keyboard flow
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || showCanvas) return;
      if (evaluation !== "idle") {
        e.preventDefault();
        handleNext();
        return;
      }
      if (answerValue.trim()) {
        const activeTag = document.activeElement?.tagName.toLowerCase();
        if (activeTag !== "input") {
          e.preventDefault();
          handleCheck();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [evaluation, showCanvas, answerValue, handleNext, handleCheck]);

  const handleAskAiExplain = async () => {
    if (!currentQuestion) return;
    setAiExplainLoading(true);
    setAiExplainError(null);
    try {
      const res = await callGeminiTutor({
        action: "explain",
        subject: currentQuestion.subject,
        question_text: currentQuestion.question_text,
        options: currentQuestion.options,
        correct_answer: currentQuestion.correct_answer,
        user_answer: answerValue.trim() || undefined,
        explanation: currentQuestion.explanation,
      });
      setAiExplanation(res.reply);
    } catch (err) {
      if (currentQuestion.explanation) {
        setAiExplanation(currentQuestion.explanation);
      } else {
        setAiExplainError(
          err instanceof Error ? err.message : "AI vysvětlení se nepodařilo načíst.",
        );
      }
    } finally {
      setAiExplainLoading(false);
    }
  };

  if (!currentQuestion) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-6 text-center">
        <div className="max-w-md rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">Žádné úlohy k zobrazení</h2>
          <p className="mt-2 text-sm text-slate-600">
            {mode === "mistakes"
              ? "Nemáš žádné chyby k opravě."
              : "Tato relace zatím neobsahuje žádné úlohy."}
          </p>
          <button
            type="button"
            onClick={() => navigate("/")}
            className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Zpět na přehled
          </button>
        </div>
      </div>
    );
  }

  const headerTitle =
    mode === "adaptive"
      ? activeSubjectFilter === "oboje"
        ? "Adaptivní učení • Matematika & ČJ"
        : activeSubjectFilter === "cestina"
          ? "Adaptivní učení • Český jazyk"
          : "Adaptivní učení • Matematika"
      : mode === "mistakes"
        ? `Oprava chyb (${subject === "cestina" ? "Český jazyk" : "Matematika"})`
        : mission?.title || "Procvičování";

  const bucketBadge = currentAdaptiveItem ? BUCKET_LABELS[currentAdaptiveItem.bucket] : null;

  return (
    <div className="min-h-screen bg-slate-50 pb-36">
      {/* Top Progress Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto max-w-4xl px-4 py-3 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Přehled</span>
            </button>

            <div className="min-w-0 text-center">
              <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                {headerTitle}
              </h1>
              {mode === "adaptive" && adaptiveSolvedTotal > 0 && (
                <p className="text-[11px] font-semibold text-indigo-600">
                  Celkem v této relaci vyřešeno: {adaptiveSolvedTotal}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handlePrev}
                disabled={currentIndex === 0}
                className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-30"
                aria-label="Předchozí úloha"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[3.2rem] text-center text-xs font-bold tabular-nums text-slate-700">
                {currentIndex + 1}/{sessionLength}
              </span>
              <button
                type="button"
                onClick={() => currentIndex < sessionLength - 1 && setCurrentIndex((i) => i + 1)}
                disabled={currentIndex >= sessionLength - 1}
                className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:opacity-30"
                aria-label="Další úloha"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Segmented Progress Bar */}
          <div className="mt-3 flex items-center gap-1">
            {(mode === "adaptive" ? adaptiveQueue.map((i) => i.question) : staticQuestions).map(
              (q, idx) => {
                const saved =
                  mode === "adaptive" ? adaptiveRoundResults[idx] : progressMap[q.id]?.status;
                let colorClass = "bg-slate-200 hover:bg-slate-300";
                if (idx === currentIndex) {
                  colorClass = "bg-indigo-600 ring-2 ring-indigo-200";
                } else if (saved === "correct") {
                  colorClass = "bg-emerald-500 hover:bg-emerald-600";
                } else if (saved === "wrong") {
                  colorClass = "bg-rose-500 hover:bg-rose-600";
                }
                return (
                  <button
                    key={`${q.id}-${idx}`}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    title={`Úloha ${idx + 1}`}
                    className={`h-2.5 flex-1 rounded-full transition-all ${colorClass}`}
                  />
                );
              },
            )}
          </div>
        </div>
      </header>

      {/* Main Question Card */}
      <main className="mx-auto max-w-3xl space-y-5 px-4 pt-6 sm:px-6">
        <article className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-7">
          {/* Meta Badges */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {bucketBadge && (
                <span className={`rounded-xl border px-2.5 py-1 text-xs font-bold ${bucketBadge.style}`}>
                  {bucketBadge.label}
                </span>
              )}
              <span className="rounded-xl bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                {currentQuestion.topic_tag}
              </span>
              <span className="rounded-xl bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                {currentQuestion.source_year}
              </span>
              {currentQuestion.question_number !== null && (
                <span className="rounded-xl bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700">
                  Úloha {currentQuestion.question_number}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowCanvas(true)}
              className="inline-flex items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-bold text-indigo-700 transition hover:bg-indigo-100"
            >
              <PenTool className="h-4 w-4" />
              <span>Plocha na počítání</span>
            </button>
          </div>

          {/* Question Text */}
          <div className="text-base text-slate-900 sm:text-lg">
            <MathText text={currentQuestion.question_text} />
          </div>

          {/* SVG Diagram or Image */}
          {(currentQuestion.diagram_svg || currentQuestion.image_url) && (
            <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
              {currentQuestion.diagram_svg ? (
                <div
                  className="diagram-container"
                  dangerouslySetInnerHTML={{ __html: currentQuestion.diagram_svg }}
                />
              ) : (
                <img
                  src={currentQuestion.image_url || ""}
                  alt="Nákres k úloze"
                  className="mx-auto max-h-64 rounded-xl object-contain"
                />
              )}
            </div>
          )}

          {/* Answer Input Area */}
          <div className="mt-6 space-y-4">
            {currentQuestion.answer_type === "abcd" && currentQuestion.options && (
              <div className="grid gap-2.5">
                {currentQuestion.options.map((opt, idx) => {
                  const optKey = extractOptionKey(opt);
                  const isSelected =
                    extractOptionKey(answerValue).toUpperCase() === optKey.toUpperCase();
                  const isRightOpt =
                    extractOptionKey(currentQuestion.correct_answer).toUpperCase() ===
                    optKey.toUpperCase();

                  let btnStyle =
                    "border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-indigo-50/40";
                  if (evaluation === "idle" && isSelected) {
                    btnStyle = "border-indigo-600 bg-indigo-50 text-indigo-900 ring-2 ring-indigo-100";
                  } else if (evaluation === "correct" && isSelected) {
                    btnStyle = "border-emerald-500 bg-emerald-50 text-emerald-900";
                  } else if (evaluation === "wrong" && isSelected) {
                    btnStyle = "border-rose-500 bg-rose-50 text-rose-900";
                  } else if (showCorrectAnswer && isRightOpt) {
                    btnStyle = "border-emerald-500 bg-emerald-50 text-emerald-900";
                  }

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={evaluation !== "idle"}
                      onClick={() => setAnswerValue(optKey)}
                      className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3.5 text-left text-sm font-medium transition sm:text-base ${btnStyle}`}
                    >
                      <MathText text={opt} />
                    </button>
                  );
                })}
              </div>
            )}

            {currentQuestion.answer_type === "ano_ne" && (
              <div className="grid grid-cols-2 gap-3">
                {(currentQuestion.options && currentQuestion.options.length > 0
                  ? currentQuestion.options
                  : ["ANO", "NE"]
                ).map((opt) => {
                  const selected = answerValue.toUpperCase() === opt.toUpperCase();
                  const isRight =
                    currentQuestion.correct_answer.toUpperCase() === opt.toUpperCase();

                  let btnStyle =
                    "border-slate-200 bg-white text-slate-800 hover:border-indigo-300";
                  if (evaluation === "idle" && selected) {
                    btnStyle = "border-indigo-600 bg-indigo-50 text-indigo-800 ring-2 ring-indigo-100";
                  } else if (evaluation === "correct" && selected) {
                    btnStyle = "border-emerald-500 bg-emerald-50 text-emerald-800";
                  } else if (evaluation === "wrong" && selected) {
                    btnStyle = "border-rose-500 bg-rose-50 text-rose-800";
                  } else if (showCorrectAnswer && isRight) {
                    btnStyle = "border-emerald-500 bg-emerald-50 text-emerald-800";
                  }

                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={evaluation !== "idle"}
                      onClick={() => setAnswerValue(opt)}
                      className={`rounded-2xl border py-4 text-center text-base font-bold transition ${btnStyle}`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            )}

            {currentQuestion.answer_type === "input" && (
              <div className="space-y-3">
                <input
                  ref={inputRef}
                  type="text"
                  value={answerValue}
                  disabled={evaluation !== "idle"}
                  onChange={(e) => setAnswerValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && evaluation === "idle") {
                      e.preventDefault();
                      e.stopPropagation();
                      handleCheck();
                    }
                  }}
                  placeholder="Napiš svoji odpověď a stiskni Enter..."
                  className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-base font-semibold text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-3 focus:ring-indigo-100 disabled:bg-slate-50"
                />

                {/* Quick Math Symbol Bar */}
                {currentQuestion.subject === "matematika" && evaluation === "idle" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-500">Rychlé znaky:</span>
                    {MATH_SYMBOLS.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => insertSymbol(sym)}
                        className="flex h-9 min-w-[2.4rem] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                )}

                {/* Collapsible Format Help */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowFormatHelp((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-indigo-600"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    <span>Jak zapisovat výsledky?</span>
                    {showFormatHelp ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {showFormatHelp && (
                    <div className="mt-2 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
                      <ul className="list-disc space-y-1 pl-4">
                        <li>
                          Desetinná čísla piš s čárkou nebo tečkou (např. <code>3,5</code> nebo{" "}
                          <code>3.5</code>).
                        </li>
                        <li>
                          Zlomky zapisuj pomocí lomítka, např. <code>3/4</code>.
                        </li>
                        <li>
                          Mocniny můžeš psát pomocí stříšky, např. <code>x^2</code> nebo{" "}
                          <code>cm2</code>.
                        </li>
                        <li>Jednotky (cm, %, Kč) můžeš napsat, ale nejsou nutné, pokud není řečeno jinak.</li>
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              {evaluation === "idle" && (
                <button
                  type="button"
                  disabled={!answerValue.trim()}
                  onClick={() => handleCheck()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-3.5 text-sm font-bold text-white shadow-sm transition hover:from-indigo-700 hover:to-violet-700 disabled:opacity-45 sm:flex-none"
                >
                  Zkontrolovat odpověď
                </button>
              )}

              <button
                type="button"
                onClick={handleAskAiExplain}
                disabled={aiExplainLoading}
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-violet-200 bg-violet-50/70 px-4 py-3.5 text-sm font-semibold text-violet-700 transition hover:bg-violet-100 disabled:opacity-60"
              >
                {aiExplainLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>Proč je to takhle? Vysvětlí ti to AI</span>
              </button>
            </div>
          </div>
        </article>

        {/* Revealed Correct Answer Box */}
        {showCorrectAnswer && (
          <div className="rounded-3xl border border-indigo-200 bg-indigo-50/80 p-5 text-sm text-indigo-950">
            <div className="font-bold">
              Správná odpověď: <span className="text-indigo-700">{currentQuestion.correct_answer}</span>
            </div>
            {currentQuestion.explanation && (
              <div className="mt-2 text-slate-700">
                <MathText text={currentQuestion.explanation} />
              </div>
            )}
          </div>
        )}

        {/* AI Explanation Drawer */}
        {(aiExplanation || aiExplainError) && (
          <div className="rounded-3xl border border-violet-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-2 flex items-center gap-2 text-sm font-bold text-violet-700">
              <Sparkles className="h-4 w-4" />
              <span>AI vysvětlení krok za krokem</span>
            </div>
            {aiExplainError ? (
              <p className="text-sm font-medium text-rose-600">{aiExplainError}</p>
            ) : (
              <div className="text-sm text-slate-800 sm:text-base">
                <MathText text={aiExplanation || ""} />
              </div>
            )}
          </div>
        )}
      </main>

      {/* Bottom Evaluation Status Bar */}
      {evaluation !== "idle" && (
        <div
          className={`fixed inset-x-0 bottom-0 z-40 border-t px-4 py-4 shadow-lg backdrop-blur-md sm:px-6 ${
            evaluation === "correct"
              ? "border-emerald-200 bg-emerald-50/95"
              : "border-rose-200 bg-rose-50/95"
          }`}
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              {evaluation === "correct" ? (
                <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="h-7 w-7 shrink-0 text-rose-600" />
              )}
              <div>
                <p
                  className={`text-base font-extrabold ${
                    evaluation === "correct" ? "text-emerald-900" : "text-rose-900"
                  }`}
                >
                  {evaluation === "correct" ? "Správně! Skvělá práce." : "Tohle ne, nevadí!"}
                </p>
                <p
                  className={`text-xs font-medium ${
                    evaluation === "correct" ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  {evaluation === "correct"
                    ? "Stiskni Enter nebo klikni na Další pro okamžité pokračování."
                    : mode === "adaptive"
                      ? "Zařadili jsme ti úlohu k zopakování později v relaci."
                      : "Zkus se podívat na postup nebo to zkus znovu."}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {evaluation === "wrong" && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowCorrectAnswer(true)}
                    className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-200 bg-white px-3.5 py-2.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100/60"
                  >
                    <Eye className="h-4 w-4" />
                    <span>Ukázat správnou odpověď</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Zkusit znovu</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={handleNext}
                className={`inline-flex items-center gap-1.5 rounded-2xl px-5 py-2.5 text-sm font-bold text-white shadow-xs transition ${
                  evaluation === "correct"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-rose-600 hover:bg-rose-700"
                }`}
              >
                <span>
                  {mode !== "adaptive" && currentIndex >= sessionLength - 1
                    ? "Dokončit"
                    : "Další >"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Scratchpad Canvas */}
      {showCanvas && (
        <ScratchpadCanvas
          question={currentQuestion}
          strokes={canvasByQuestion[currentQuestion.id] ?? []}
          onStrokesChange={(nextStrokes) =>
            setCanvasByQuestion((prev) => ({
              ...prev,
              [currentQuestion.id]: nextStrokes,
            }))
          }
          onClose={() => setShowCanvas(false)}
        />
      )}
    </div>
  );
};
