import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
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
import { buildAdaptiveBatch, pickSimilarQuestion } from "../lib/adaptive";
import { extractOptionKey, isAnswerCorrect } from "../lib/answerCheck";
import { renderStrokesToPngBase64 } from "../lib/canvasExport";
import { callGeminiTutor } from "../lib/supabase";
import type {
  AdaptiveBucket,
  AdaptiveItem,
  Mission,
  ProgressEntry,
  ProgressStatus,
  Question,
  SessionMode,
  Stroke,
  StudySession,
  Subject,
  SubjectFilter,
  TopicStat,
} from "../types";
import { MathText } from "./MathText";
import { ScratchpadCanvas } from "./ScratchpadCanvas";

interface TrainerPageProps {
  mode: SessionMode | "resume";
  missions: Mission[];
  questions: Question[];
  sessions: StudySession[];
  progressMap: Record<string, ProgressEntry>;
  topicStatsMap: Record<string, TopicStat>;
  onSaveProgress: (
    question: Question,
    status: ProgressStatus,
    userAnswer: string | null,
    extra?: {
      sessionId?: string | null;
      strokes?: Stroke[];
      aiFeedback?: string | null;
    },
  ) => Promise<string | null>;
  onAttachAiFeedback: (
    attemptId: string | null,
    questionId: string,
    aiFeedback: string,
    strokes?: Stroke[],
  ) => Promise<void>;
  onUpsertSession: (session: StudySession, options?: { debounceRemoteMs?: number }) => void;
}

const MATH_SYMBOLS = ["-", "×", ":", ",", "/", "^"];

const BUCKET_LABELS: Record<AdaptiveBucket, { label: string; style: string }> = {
  weak: { label: "Slabší téma", style: "bg-rose-50 text-rose-700 border-rose-200" },
  new: { label: "Nové téma", style: "bg-sky-50 text-sky-700 border-sky-200" },
  review: { label: "Opakování", style: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  retry: { label: "Znovu k opravě", style: "bg-amber-50 text-amber-700 border-amber-200" },
  similar: { label: "Podobná úloha", style: "bg-amber-50 text-amber-800 border-amber-300" },
};

export const TrainerPage: React.FC<TrainerPageProps> = ({
  mode,
  missions,
  questions,
  sessions,
  progressMap,
  topicStatsMap,
  onSaveProgress,
  onAttachAiFeedback,
  onUpsertSession,
}) => {
  const { missionId, subject, subjectFilter, sessionId } = useParams<{
    missionId?: string;
    subject?: Subject;
    subjectFilter?: SubjectFilter;
    sessionId?: string;
  }>();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const resumedSession = useMemo(
    () => (mode === "resume" ? sessions.find((s) => s.id === sessionId) ?? null : null),
    [mode, sessions, sessionId],
  );

  const effectiveMode: SessionMode =
    mode === "resume" ? resumedSession?.mode ?? "adaptive" : mode;

  const activeSubjectFilter: SubjectFilter = useMemo(() => {
    if (mode === "resume" && resumedSession) return resumedSession.subject;
    if (mode === "mistakes" && subject) return subject;
    if (subjectFilter === "matematika" || subjectFilter === "cestina" || subjectFilter === "oboje") {
      return subjectFilter;
    }
    return "oboje";
  }, [mode, resumedSession, subject, subjectFilter]);

  const effectiveMissionId = mode === "resume" ? resumedSession?.mission_id ?? undefined : missionId;
  const mission = useMemo(
    () => (effectiveMode === "mission" ? missions.find((m) => m.id === effectiveMissionId) ?? null : null),
    [effectiveMode, missions, effectiveMissionId],
  );

  const [mistakeIdsSnapshot] = useState<string[]>(() => {
    if (mode !== "mistakes") return [];
    return questions
      .filter((q) => (!subject || q.subject === subject) && progressMap[q.id]?.status === "wrong")
      .map((q) => q.id);
  });

  const [sessionQueue, setSessionQueue] = useState<AdaptiveItem[]>([]);
  const [sessionResults, setSessionResults] = useState<
    Record<number, "correct" | "partial" | "wrong">
  >({});
  const [adaptiveSolvedTotal, setAdaptiveSolvedTotal] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [canvasByQuestion, setCanvasByQuestion] = useState<Record<string, Stroke[]>>({});
  const [assistedSlots, setAssistedSlots] = useState<Record<number, boolean>>({});

  const recentIdsRef = useRef<Set<string>>(new Set());
  const activeSessionRef = useRef<StudySession | null>(null);
  const canvasSaveTimerRef = useRef<number | null>(null);
  const lastAttemptIdRef = useRef<string | null>(null);
  const pendingAiFeedbackRef = useRef<{ questionId: string; reply: string } | null>(null);

  const persistSession = useCallback(
    (
      patch: Partial<StudySession>,
      options?: { debounceRemoteMs?: number },
    ) => {
      const current = activeSessionRef.current;
      if (!current) return;
      const updated: StudySession = {
        ...current,
        ...patch,
        updated_at: new Date().toISOString(),
      };
      activeSessionRef.current = updated;
      onUpsertSession(updated, options);
    },
    [onUpsertSession],
  );

  // Initialize queue & activeSessionRef once catalog is loaded
  useEffect(() => {
    if (questions.length === 0 || sessionQueue.length > 0) return;

    if (mode === "resume") {
      if (!resumedSession) return;
      const byId = new Map<string, Question>();
      for (const q of questions) byId.set(q.id, q);

      const rehydrated: AdaptiveItem[] = [];
      for (const ref of resumedSession.question_ids) {
        const q = byId.get(ref.id);
        if (q) {
          rehydrated.push({ question: q, bucket: ref.bucket });
          recentIdsRef.current.add(q.id);
        }
      }
      if (rehydrated.length === 0) return;

      const restoredIdx = Math.min(
        Math.max(0, resumedSession.current_index || 0),
        rehydrated.length - 1,
      );
      activeSessionRef.current = resumedSession;
      setSessionQueue(rehydrated);
      setSessionResults(resumedSession.results || {});
      setCanvasByQuestion(resumedSession.draft_canvases || {});
      setCurrentIndex(restoredIdx);
      setAdaptiveSolvedTotal(Object.keys(resumedSession.results || {}).length);
      return;
    }

    let initialQueue: AdaptiveItem[] = [];
    let sessionTitle = "";
    let sessionSubject: SubjectFilter = activeSubjectFilter;

    if (mode === "adaptive") {
      initialQueue = buildAdaptiveBatch({
        questions,
        progressMap,
        topicStatsMap,
        subjectFilter: activeSubjectFilter,
        batchSize: 15,
      });
      sessionTitle =
        activeSubjectFilter === "oboje"
          ? "Adaptivní učení • Matematika & ČJ"
          : activeSubjectFilter === "cestina"
            ? "Adaptivní učení • Český jazyk"
            : "Adaptivní učení • Matematika";
    } else if (mode === "mistakes") {
      const idSet = new Set(mistakeIdsSnapshot);
      initialQueue = questions
        .filter((q) => idSet.has(q.id))
        .map((q) => ({ question: q, bucket: "retry" as AdaptiveBucket }));
      sessionTitle = `Oprava chyb (${subject === "cestina" ? "Český jazyk" : "Matematika"})`;
      sessionSubject = subject || "matematika";
    } else if (mission) {
      const list =
        mission.mission_type === "topic"
          ? questions.filter((q) => q.subject === mission.subject && q.topic_tag === mission.title)
          : questions.filter(
              (q) =>
                q.subject === mission.subject &&
                (q.mission_id === mission.id || q.source_year === mission.title),
            );
      const sorted = [...list].sort((a, b) => {
        const yearCmp = a.source_year.localeCompare(b.source_year, "cs");
        if (yearCmp !== 0) return yearCmp;
        return (a.question_number ?? 999) - (b.question_number ?? 999);
      });
      initialQueue = sorted.map((q) => ({ question: q, bucket: "new" as AdaptiveBucket }));
      sessionTitle = mission.title;
      sessionSubject = mission.subject;
    }

    if (initialQueue.length === 0) return;

    for (const item of initialQueue) {
      recentIdsRef.current.add(item.question.id);
    }

    const now = new Date().toISOString();
    const newSession: StudySession = {
      id: crypto.randomUUID(),
      mode: mode as SessionMode,
      mission_id: mission?.id ?? null,
      subject: sessionSubject,
      title: sessionTitle,
      question_ids: initialQueue.map((i) => ({ id: i.question.id, bucket: i.bucket })),
      results: {},
      draft_canvases: {},
      current_index: 0,
      status: "in_progress",
      score: 0,
      started_at: now,
      updated_at: now,
    };

    activeSessionRef.current = newSession;
    setSessionQueue(initialQueue);
    onUpsertSession(newSession);
  }, [
    mode,
    questions,
    sessionQueue.length,
    resumedSession,
    progressMap,
    topicStatsMap,
    activeSubjectFilter,
    mistakeIdsSnapshot,
    subject,
    mission,
    onUpsertSession,
  ]);

  // Flush session snapshot on unmount or tab close
  useEffect(() => {
    const flush = () => {
      if (activeSessionRef.current) {
        onUpsertSession(activeSessionRef.current);
      }
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      if (canvasSaveTimerRef.current) {
        window.clearTimeout(canvasSaveTimerRef.current);
      }
      flush();
    };
  }, [onUpsertSession]);

  const [answerValue, setAnswerValue] = useState("");
  const [evaluation, setEvaluation] = useState<"idle" | "correct" | "partial" | "wrong">("idle");
  const [gaveUp, setGaveUp] = useState(false);
  const [showCorrectAnswer, setShowCorrectAnswer] = useState(false);
  const [showFormatHelp, setShowFormatHelp] = useState(false);
  const [showCanvas, setShowCanvas] = useState(false);

  const [fallbackExplanation, setFallbackExplanation] = useState<string | null>(null);
  const [fallbackExplainLoading, setFallbackExplainLoading] = useState(false);
  const [aiExplainLoading, setAiExplainLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiEmptyCanvasNotice, setAiEmptyCanvasNotice] = useState<string | null>(null);
  const [aiExplainError, setAiExplainError] = useState<string | null>(null);

  const currentItem = sessionQueue[currentIndex] ?? null;
  const currentQuestion = currentItem?.question ?? null;
  const sessionLength = sessionQueue.length;

  useEffect(() => {
    setAnswerValue("");
    setEvaluation("idle");
    setGaveUp(false);
    setShowCorrectAnswer(false);
    setFallbackExplanation(null);
    setFallbackExplainLoading(false);
    setAiExplanation(null);
    setAiEmptyCanvasNotice(null);
    setAiExplainError(null);
    lastAttemptIdRef.current = null;
    pendingAiFeedbackRef.current = null;
    if (currentQuestion?.answer_type === "input") {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [currentQuestion?.id, currentIndex]);

  const markSlotAssisted = useCallback((idx: number) => {
    setAssistedSlots((prev) => ({ ...prev, [idx]: true }));
  }, []);

  const handleCanvasStrokesChange = useCallback(
    (questionId: string, nextStrokes: Stroke[]) => {
      setCanvasByQuestion((prev) => {
        const updatedCanvases = { ...prev, [questionId]: nextStrokes };
        if (canvasSaveTimerRef.current) {
          window.clearTimeout(canvasSaveTimerRef.current);
        }
        canvasSaveTimerRef.current = window.setTimeout(() => {
          persistSession({ draft_canvases: updatedCanvases }, { debounceRemoteMs: 1200 });
        }, 350);
        return updatedCanvases;
      });
    },
    [persistSession],
  );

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

      const isRight = isAnswerCorrect(currentQuestion, raw);
      let status: ProgressStatus;
      let nextQueue = sessionQueue;

      if (isRight) {
        const hadHelpOrFollowup =
          Boolean(assistedSlots[currentIndex]) || currentItem?.bucket === "similar";
        status = hadHelpOrFollowup ? "partial" : "correct";
        setEvaluation(status);
      } else {
        status = "wrong";
        setEvaluation("wrong");
        markSlotAssisted(currentIndex);

        const nextItem = sessionQueue[currentIndex + 1];
        const alreadyHasSimilarNext =
          nextItem &&
          nextItem.bucket === "similar" &&
          nextItem.question.topic_tag === currentQuestion.topic_tag;

        if (!alreadyHasSimilarNext) {
          const similar = pickSimilarQuestion({
            questions,
            currentQuestion,
            excludeIds: recentIdsRef.current,
            progressMap,
          });
          if (similar) {
            recentIdsRef.current.add(similar.id);
            nextQueue = [...sessionQueue];
            nextQueue.splice(currentIndex + 1, 0, {
              question: similar,
              bucket: "similar",
            });
            setSessionQueue(nextQueue);
          }
        }
      }

      if (effectiveMode === "adaptive") {
        setAdaptiveSolvedTotal((n) => n + 1);
      }

      const nextResults: Record<number, "correct" | "partial" | "wrong"> = {
        ...sessionResults,
        [currentIndex]: status as "correct" | "partial" | "wrong",
      };
      setSessionResults(nextResults);

      const newScore = Object.values(nextResults).filter(
        (r) => r === "correct" || r === "partial",
      ).length;

      persistSession({
        question_ids: nextQueue.map((i) => ({ id: i.question.id, bucket: i.bucket })),
        results: nextResults,
        score: newScore,
        current_index: currentIndex,
      });

      const pendingFeedback =
        pendingAiFeedbackRef.current?.questionId === currentQuestion.id
          ? pendingAiFeedbackRef.current.reply
          : null;

      const attemptId = await onSaveProgress(currentQuestion, status, raw.trim(), {
        sessionId: activeSessionRef.current?.id ?? null,
        strokes: canvasByQuestion[currentQuestion.id],
        aiFeedback: pendingFeedback,
      });
      lastAttemptIdRef.current = attemptId;
    },
    [
      currentQuestion,
      evaluation,
      answerValue,
      sessionQueue,
      assistedSlots,
      currentIndex,
      currentItem?.bucket,
      questions,
      progressMap,
      effectiveMode,
      sessionResults,
      persistSession,
      onSaveProgress,
      canvasByQuestion,
      markSlotAssisted,
    ],
  );

  const handleRetry = () => {
    markSlotAssisted(currentIndex);
    setEvaluation("idle");
    setGaveUp(false);
    setShowCorrectAnswer(false);
    setAnswerValue("");
    if (currentQuestion?.answer_type === "input") {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const handleIDontKnow = useCallback(async () => {
    if (!currentQuestion || evaluation !== "idle") return;

    setGaveUp(true);
    setEvaluation("wrong");
    setShowCorrectAnswer(true);
    markSlotAssisted(currentIndex);

    let nextQueue = sessionQueue;
    const nextItem = sessionQueue[currentIndex + 1];
    const alreadyHasSimilarNext =
      nextItem &&
      nextItem.bucket === "similar" &&
      nextItem.question.topic_tag === currentQuestion.topic_tag;

    if (!alreadyHasSimilarNext) {
      const similar = pickSimilarQuestion({
        questions,
        currentQuestion,
        excludeIds: recentIdsRef.current,
        progressMap,
      });
      if (similar) {
        recentIdsRef.current.add(similar.id);
        nextQueue = [...sessionQueue];
        nextQueue.splice(currentIndex + 1, 0, {
          question: similar,
          bucket: "similar",
        });
        setSessionQueue(nextQueue);
      }
    }

    if (effectiveMode === "adaptive") {
      setAdaptiveSolvedTotal((n) => n + 1);
    }

    const nextResults: Record<number, "correct" | "partial" | "wrong"> = {
      ...sessionResults,
      [currentIndex]: "wrong",
    };
    setSessionResults(nextResults);

    const newScore = Object.values(nextResults).filter(
      (r) => r === "correct" || r === "partial",
    ).length;

    persistSession({
      question_ids: nextQueue.map((i) => ({ id: i.question.id, bucket: i.bucket })),
      results: nextResults,
      score: newScore,
      current_index: currentIndex,
    });

    const attemptId = await onSaveProgress(
      currentQuestion,
      "wrong",
      answerValue.trim() || "(Nevím jak na to)",
      {
        sessionId: activeSessionRef.current?.id ?? null,
        strokes: canvasByQuestion[currentQuestion.id],
      },
    );
    lastAttemptIdRef.current = attemptId;

    if (!currentQuestion.explanation?.trim()) {
      setFallbackExplainLoading(true);
      try {
        const res = await callGeminiTutor({
          action: "explain",
          subject: currentQuestion.subject,
          question_text: currentQuestion.question_text,
          options: currentQuestion.options,
          correct_answer: currentQuestion.correct_answer,
        });
        setFallbackExplanation(res.reply);
        if (attemptId) {
          await onAttachAiFeedback(
            attemptId,
            currentQuestion.id,
            res.reply,
            canvasByQuestion[currentQuestion.id],
          );
        }
      } catch {
        // Ignore; base answer box still shows correct_answer
      } finally {
        setFallbackExplainLoading(false);
      }
    }
  }, [
    currentQuestion,
    evaluation,
    markSlotAssisted,
    currentIndex,
    sessionQueue,
    questions,
    progressMap,
    effectiveMode,
    sessionResults,
    persistSession,
    onSaveProgress,
    answerValue,
    canvasByQuestion,
    onAttachAiFeedback,
  ]);

  const handleNext = useCallback(() => {
    if (currentIndex < sessionLength - 1) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      persistSession({ current_index: nextIdx });
      return;
    }

    if (effectiveMode === "adaptive") {
      if (recentIdsRef.current.size > Math.max(40, questions.length * 0.6)) {
        recentIdsRef.current.clear();
      }
      const nextBatch = buildAdaptiveBatch({
        questions,
        progressMap,
        topicStatsMap,
        subjectFilter: activeSubjectFilter,
        batchSize: 15,
        excludeLastId: currentQuestion?.id ?? null,
        recentIds: recentIdsRef.current,
      });
      for (const item of nextBatch) {
        recentIdsRef.current.add(item.question.id);
      }
      setSessionQueue(nextBatch);
      setSessionResults({});
      setAssistedSlots({});
      setCurrentIndex(0);
      persistSession({
        question_ids: nextBatch.map((i) => ({ id: i.question.id, bucket: i.bucket })),
        results: {},
        current_index: 0,
      });
      return;
    }

    persistSession({ status: "completed", current_index: currentIndex });
    navigate("/trenink");
  }, [
    currentIndex,
    sessionLength,
    effectiveMode,
    questions,
    progressMap,
    topicStatsMap,
    activeSubjectFilter,
    currentQuestion?.id,
    persistSession,
    navigate,
  ]);

  const handlePrev = () => {
    if (currentIndex > 0) {
      const prevIdx = currentIndex - 1;
      setCurrentIndex(prevIdx);
      persistSession({ current_index: prevIdx });
    }
  };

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

  const handleAskAiExplainCanvas = async () => {
    if (!currentQuestion) return;
    const strokes = canvasByQuestion[currentQuestion.id] ?? [];

    setAiExplainError(null);
    setAiExplanation(null);
    setAiEmptyCanvasNotice(null);

    if (strokes.length === 0) {
      setAiEmptyCanvasNotice(
        "Napiš svůj postup do Plochy na počítání, ať ti AI může zkontrolovat, kde děláš chybu.",
      );
      return;
    }

    const imageBase64 = renderStrokesToPngBase64(strokes);
    if (!imageBase64) {
      setAiEmptyCanvasNotice(
        "Napiš svůj postup do Plochy na počítání, ať ti AI může zkontrolovat, kde děláš chybu.",
      );
      return;
    }

    markSlotAssisted(currentIndex);
    setAiExplainLoading(true);
    try {
      const res = await callGeminiTutor({
        action: "check_canvas",
        subject: currentQuestion.subject,
        question_text: currentQuestion.question_text,
        correct_answer: currentQuestion.correct_answer,
        user_answer: answerValue.trim() || undefined,
        image_base64: imageBase64,
      });
      setAiExplanation(res.reply);
      pendingAiFeedbackRef.current = { questionId: currentQuestion.id, reply: res.reply };
      if (lastAttemptIdRef.current) {
        await onAttachAiFeedback(
          lastAttemptIdRef.current,
          currentQuestion.id,
          res.reply,
          strokes,
        );
      }
    } catch (err) {
      setAiExplainError(
        err instanceof Error ? err.message : "AI kontrola zápisu z plochy se nezdařila.",
      );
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
            {effectiveMode === "mistakes"
              ? "Nemáš žádné chyby k opravě."
              : "Tato relace zatím neobsahuje žádné úlohy nebo se načítá."}
          </p>
          <button
            type="button"
            onClick={() => navigate("/trenink")}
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
    activeSessionRef.current?.title ||
    (effectiveMode === "adaptive"
      ? activeSubjectFilter === "oboje"
        ? "Adaptivní učení • Matematika & ČJ"
        : activeSubjectFilter === "cestina"
          ? "Adaptivní učení • Český jazyk"
          : "Adaptivní učení • Matematika"
      : effectiveMode === "mistakes"
        ? `Oprava chyb (${activeSubjectFilter === "cestina" ? "Český jazyk" : "Matematika"})`
        : mission?.title || "Procvičování");

  const bucketBadge =
    effectiveMode === "adaptive" || currentItem?.bucket === "similar"
      ? BUCKET_LABELS[currentItem.bucket]
      : null;

  const hasSimilarNext =
    evaluation === "wrong" && sessionQueue[currentIndex + 1]?.bucket === "similar";

  return (
    <div className="min-h-screen bg-slate-50 pb-40">
      {/* Top Progress Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto max-w-4xl px-4 py-3 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                if (activeSessionRef.current) onUpsertSession(activeSessionRef.current);
                navigate("/trenink");
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Přehled</span>
            </button>

            <div className="min-w-0 text-center">
              <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                {headerTitle}
              </h1>
              {effectiveMode === "adaptive" && adaptiveSolvedTotal > 0 && (
                <p className="text-[11px] font-semibold text-indigo-600">
                  Celkem v relaci vyřešeno: {adaptiveSolvedTotal} • průběžně uloženo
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
                onClick={() => {
                  if (currentIndex < sessionLength - 1) {
                    const nextIdx = currentIndex + 1;
                    setCurrentIndex(nextIdx);
                    persistSession({ current_index: nextIdx });
                  }
                }}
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
            {sessionQueue.map((item, idx) => {
              const saved =
                sessionResults[idx] ??
                (effectiveMode !== "adaptive"
                  ? progressMap[item.question.id]?.status
                  : undefined);
              let colorClass = "bg-slate-200 hover:bg-slate-300";
              if (idx === currentIndex) {
                colorClass = "bg-indigo-600 ring-2 ring-indigo-200";
              } else if (saved === "correct") {
                colorClass = "bg-emerald-500 hover:bg-emerald-600";
              } else if (saved === "partial") {
                colorClass = "bg-amber-400 hover:bg-amber-500";
              } else if (saved === "wrong") {
                colorClass = "bg-rose-500 hover:bg-rose-600";
              }
              return (
                <button
                  key={`${item.question.id}-${idx}`}
                  type="button"
                  onClick={() => {
                    setCurrentIndex(idx);
                    persistSession({ current_index: idx });
                  }}
                  title={`Úloha ${idx + 1}`}
                  className={`h-2.5 flex-1 rounded-full transition-all ${colorClass}`}
                />
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Question Card */}
      <main className="mx-auto max-w-3xl space-y-5 px-4 pt-6 sm:px-6">
        <article className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-7">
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
              <span>
                Plocha na počítání
                {(canvasByQuestion[currentQuestion.id]?.length ?? 0) > 0 ? " (napsáno)" : ""}
              </span>
            </button>
          </div>

          <div className="text-base text-slate-900 sm:text-lg">
            <MathText text={currentQuestion.question_text} />
          </div>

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
                  } else if (evaluation === "partial" && isSelected) {
                    btnStyle = "border-amber-500 bg-amber-50 text-amber-900";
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
                  } else if (evaluation === "partial" && selected) {
                    btnStyle = "border-amber-500 bg-amber-50 text-amber-800";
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

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {evaluation === "idle" && (
                <>
                  <button
                    type="button"
                    disabled={!answerValue.trim()}
                    onClick={() => handleCheck()}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-6 py-3.5 text-sm font-bold text-white shadow-sm transition hover:from-indigo-700 hover:to-violet-700 disabled:opacity-45 sm:flex-none"
                  >
                    Zkontrolovat odpověď
                  </button>
                  <button
                    type="button"
                    onClick={handleIDontKnow}
                    className="inline-flex items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-3.5 text-sm font-semibold text-rose-700 transition hover:bg-rose-100"
                  >
                    <HelpCircle className="h-4 w-4" />
                    <span>Nevím jak na to</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={handleAskAiExplainCanvas}
                disabled={aiExplainLoading}
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-violet-200 bg-violet-50/70 px-4 py-3.5 text-sm font-semibold text-violet-700 transition hover:bg-violet-100 disabled:opacity-60"
              >
                {aiExplainLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>Vysvětlit pomocí AI</span>
              </button>
            </div>
          </div>
        </article>

        {evaluation === "wrong" && (
          <div className="rounded-3xl border border-rose-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-rose-700">
                <BookOpenCheck className="h-4 w-4" />
                <span>{gaveUp ? "Správná odpověď a postup" : "Vysvětlení chyby a správný postup"}</span>
              </div>
              <span className="rounded-xl bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                Správná odpověď: {currentQuestion.correct_answer}
              </span>
            </div>
            <div className="text-sm text-slate-800 sm:text-base">
              {fallbackExplainLoading ? (
                <div className="inline-flex items-center gap-2 text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Generuji krátký postup...</span>
                </div>
              ) : currentQuestion.explanation ? (
                <MathText text={currentQuestion.explanation} />
              ) : fallbackExplanation ? (
                <MathText text={fallbackExplanation} />
              ) : (
                <p>
                  Správný výsledek je <strong>{currentQuestion.correct_answer}</strong>. Zkus si postup zapsat do Plochy na počítání a klikni na „Vysvětlit pomocí AI“.
                </p>
              )}
            </div>
          </div>
        )}

        {showCorrectAnswer && evaluation !== "wrong" && (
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

        {aiEmptyCanvasNotice && (
          <div className="flex flex-col gap-3 rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <p className="font-medium">{aiEmptyCanvasNotice}</p>
            </div>
            <button
              type="button"
              onClick={() => setShowCanvas(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl bg-amber-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-amber-700"
            >
              <PenTool className="h-3.5 w-3.5" />
              <span>Otevřít Plochu na počítání</span>
            </button>
          </div>
        )}

        {(aiExplanation || aiExplainError) && (
          <div className="rounded-3xl border border-violet-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-2 flex items-center gap-2 text-sm font-bold text-violet-700">
              <Sparkles className="h-4 w-4" />
              <span>AI kontrola tvého zápisu z Plochy na počítání</span>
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

      {evaluation !== "idle" && (
        <div
          className={`fixed inset-x-0 bottom-0 z-40 border-t px-4 py-4 shadow-lg backdrop-blur-md sm:px-6 ${
            evaluation === "correct"
              ? "border-emerald-200 bg-emerald-50/95"
              : evaluation === "partial"
                ? "border-amber-200 bg-amber-50/95"
                : "border-rose-200 bg-rose-50/95"
          }`}
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              {evaluation === "correct" ? (
                <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-600" />
              ) : evaluation === "partial" ? (
                <AlertTriangle className="h-7 w-7 shrink-0 text-amber-600" />
              ) : (
                <XCircle className="h-7 w-7 shrink-0 text-rose-600" />
              )}
              <div>
                <p
                  className={`text-base font-extrabold ${
                    evaluation === "correct"
                      ? "text-emerald-900"
                      : evaluation === "partial"
                        ? "text-amber-900"
                        : "text-rose-900"
                  }`}
                >
                  {evaluation === "correct"
                    ? "Správně napoprvé! Skvělá práce."
                    : evaluation === "partial"
                      ? "Částečně hotovo!"
                      : gaveUp
                        ? "Nevadí, tady je postup!"
                        : "Tohle ne, nevadí!"}
                </p>
                <p
                  className={`text-xs font-medium ${
                    evaluation === "correct"
                      ? "text-emerald-700"
                      : evaluation === "partial"
                        ? "text-amber-800"
                        : "text-rose-700"
                  }`}
                >
                  {evaluation === "correct"
                    ? "Plný bod pro toto téma. Stiskni Enter nebo Další."
                    : evaluation === "partial"
                      ? "Vyřešeno s pomocí nebo na navazující úloze – téma si ještě procvičíš."
                      : hasSimilarNext
                        ? "Pod tlačítkem Další hned dostaneš podobnou úlohu ze stejného tématu."
                        : "Prostuduj si postup výše nebo to zkus znovu."}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {evaluation === "wrong" && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      markSlotAssisted(currentIndex);
                      setShowCorrectAnswer(true);
                    }}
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
                    : evaluation === "partial"
                      ? "bg-amber-600 hover:bg-amber-700"
                      : "bg-rose-600 hover:bg-rose-700"
                }`}
              >
                <span>
                  {effectiveMode !== "adaptive" && currentIndex >= sessionLength - 1
                    ? "Dokončit"
                    : hasSimilarNext
                      ? "Další (podobná) >"
                      : "Další >"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showCanvas && (
        <ScratchpadCanvas
          question={currentQuestion}
          userAnswer={answerValue}
          strokes={canvasByQuestion[currentQuestion.id] ?? []}
          onStrokesChange={(nextStrokes) =>
            handleCanvasStrokesChange(currentQuestion.id, nextStrokes)
          }
          onAiChecked={() => markSlotAssisted(currentIndex)}
          onClose={() => {
            if (activeSessionRef.current) {
              persistSession({ draft_canvases: canvasByQuestion });
            }
            setShowCanvas(false);
          }}
        />
      )}
    </div>
  );
};
