import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calculator,
  CheckCircle2,
  Clock,
  Flame,
  History,
  Image as ImageIcon,
  LogIn,
  PenTool,
  Play,
  Sparkles,
  Trash2,
  Trophy,
  User as UserIcon,
  X,
  XCircle,
} from "lucide-react";
import type { Question, StudySession, TopicStat, UserAttempt } from "../types";
import { MathText } from "./MathText";

interface ProfilePageProps {
  user: User | null;
  questions: Question[];
  attempts: UserAttempt[];
  topicStatsMap: Record<string, TopicStat>;
  inProgressSessions: StudySession[];
  onDeleteSession: (sessionId: string) => Promise<void>;
  onOpenAuth: () => void;
}

type HistoryFilter = "all" | "matematika" | "cestina" | "wrong" | "partial";

function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function computeDailyStreak(attempts: UserAttempt[]): number {
  if (attempts.length === 0) return 0;
  const days = new Set(attempts.map((a) => toLocalDateKey(a.created_at)));
  const today = new Date();
  const todayKey = toLocalDateKey(today.toISOString());

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = toLocalDateKey(yesterday.toISOString());

  let cursor = new Date(today);
  if (!days.has(todayKey)) {
    if (!days.has(yesterdayKey)) return 0;
    cursor = yesterday;
  }

  let streak = 0;
  while (days.has(toLocalDateKey(cursor.toISOString()))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function formatDateTimeCs(iso: string): string {
  try {
    return new Date(iso).toLocaleString("cs-CZ", {
      day: "numeric",
      month: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  user,
  questions,
  attempts,
  topicStatsMap,
  inProgressSessions,
  onDeleteSession,
  onOpenAuth,
}) => {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [selectedAttempt, setSelectedAttempt] = useState<UserAttempt | null>(null);

  const questionById = useMemo(() => {
    const map = new Map<string, Question>();
    for (const q of questions) map.set(q.id, q);
    return map;
  }, [questions]);

  const statsSummary = useMemo(() => {
    const calcSubjectPct = (subj: "matematika" | "cestina") => {
      const subAttempts = attempts.filter((a) => questionById.get(a.question_id)?.subject === subj);
      if (subAttempts.length === 0) return null;
      const weighted = subAttempts.reduce((acc, a) => {
        if (a.status === "correct") return acc + 1;
        if (a.status === "partial") return acc + 1 / 3;
        return acc;
      }, 0);
      return Math.round((weighted / subAttempts.length) * 100);
    };

    const topicList = Object.values(topicStatsMap).filter(
      (s) => s.correct_count + (s.partial_count ?? 0) + s.wrong_count > 0,
    );
    const masteredTopics = topicList.filter((s) => s.mastery_score >= 80).length;
    const partialTopics = topicList.filter((s) => s.mastery_score < 80).length;

    return {
      totalSolved: attempts.length,
      mathPct: calcSubjectPct("matematika"),
      czechPct: calcSubjectPct("cestina"),
      masteredTopics,
      partialTopics,
      streak: computeDailyStreak(attempts),
    };
  }, [attempts, questionById, topicStatsMap]);

  const filteredAttempts = useMemo(() => {
    return attempts.filter((a) => {
      const q = questionById.get(a.question_id);
      if (filter === "matematika") return q?.subject === "matematika";
      if (filter === "cestina") return q?.subject === "cestina";
      if (filter === "wrong") return a.status === "wrong";
      if (filter === "partial") return a.status === "partial";
      return true;
    });
  }, [attempts, questionById, filter]);

  const selectedQuestion = selectedAttempt ? questionById.get(selectedAttempt.question_id) ?? null : null;

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/trenink")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Zpět</span>
            </button>
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                <UserIcon className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-base font-extrabold text-slate-900 sm:text-lg">Můj profil</h1>
                <p className="text-xs text-slate-500">
                  {user ? user.email : "Režim Host (uloženo lokálně v prohlížeči)"}
                </p>
              </div>
            </div>
          </div>

          {!user && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Přihlásit se</span>
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 pt-6 sm:px-6">
        {/* 1. Stats Overview */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Vyřešeno úloh</span>
              <Trophy className="h-4 w-4 text-indigo-500" />
            </div>
            <p className="text-3xl font-extrabold text-slate-900">{statsSummary.totalSolved}</p>
            <p className="mt-1 text-xs text-slate-500">Celkem zaznamenaných pokusů</p>
          </div>

          <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Úspěšnost</span>
              <Calculator className="h-4 w-4 text-violet-500" />
            </div>
            <div className="flex items-baseline gap-4">
              <div>
                <span className="text-2xl font-extrabold text-indigo-600">
                  {statsSummary.mathPct !== null ? `${statsSummary.mathPct} %` : "—"}
                </span>
                <p className="text-xs font-semibold text-slate-500">Matematika</p>
              </div>
              <div className="h-7 w-px bg-slate-200" />
              <div>
                <span className="text-2xl font-extrabold text-violet-600">
                  {statsSummary.czechPct !== null ? `${statsSummary.czechPct} %` : "—"}
                </span>
                <p className="text-xs font-semibold text-slate-500">Český jazyk</p>
              </div>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Témata</span>
              <BookOpen className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="flex items-baseline gap-3">
              <span className="text-2xl font-extrabold text-emerald-600">
                {statsSummary.masteredTopics}
              </span>
              <span className="text-xs font-semibold text-slate-600">zvládnutých</span>
              <span className="text-slate-300">/</span>
              <span className="text-2xl font-extrabold text-amber-600">
                {statsSummary.partialTopics}
              </span>
              <span className="text-xs font-semibold text-slate-600">rozpracovaných</span>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs">
            <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-slate-500">
              <span>Denní streak</span>
              <Flame className="h-4 w-4 text-orange-500" />
            </div>
            <p className="text-3xl font-extrabold text-orange-600">
              {statsSummary.streak}{" "}
              <span className="text-base font-bold text-slate-600">
                {statsSummary.streak === 1 ? "den" : statsSummary.streak >= 2 && statsSummary.streak <= 4 ? "dny" : "dní"}
              </span>
            </p>
            <p className="mt-1 text-xs text-slate-500">Dnů v řadě s tréninkem</p>
          </div>
        </section>

        {/* 2. Unfinished Study Sessions */}
        <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-indigo-600" />
              <h2 className="text-lg font-extrabold text-slate-900">Rozdělané relace</h2>
            </div>
            <span className="text-xs font-semibold text-slate-500">
              {inProgressSessions.length} nedokončených
            </span>
          </div>

          {inProgressSessions.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">
              Aktuálně nemáš žádné rozdělané relace.
            </p>
          ) : (
            <div className="space-y-2.5">
              {inProgressSessions.map((s) => {
                const answered = Object.keys(s.results || {}).length;
                const total = s.question_ids.length;
                return (
                  <div
                    key={s.id}
                    className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                          {s.current_index + 1}/{total}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">
                          {s.title || "Procvičování"}
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Vyřešeno {answered} z {total} úloh • Naposledy uloženo{" "}
                        {formatDateTimeCs(s.updated_at)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onDeleteSession(s.id)}
                        title="Smazat rozdělanou relaci"
                        className="rounded-xl border border-slate-200 bg-white p-2.5 text-slate-400 transition hover:border-rose-200 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/trenink/train/session/${s.id}`)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Dokončit</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. Attempt History */}
        <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-violet-600" />
              <h2 className="text-lg font-extrabold text-slate-900">Historie všech postupů</h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "Vše"],
                  ["matematika", "Matematika"],
                  ["cestina", "Čeština"],
                  ["wrong", "Chyby"],
                  ["partial", "Částečně hotovo"],
                ] as Array<[HistoryFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    filter === key
                      ? "bg-indigo-600 text-white shadow-2xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredAttempts.length === 0 ? (
            <p className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500">
              V tomto filtru zatím nemáš žádné vyřešené úlohy.
            </p>
          ) : (
            <div className="space-y-2.5">
              {filteredAttempts.map((att) => {
                const q = questionById.get(att.question_id);
                return (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => setSelectedAttempt(att)}
                    className="flex w-full flex-col gap-2 rounded-2xl border border-slate-200/70 bg-slate-50/50 p-4 text-left transition hover:border-indigo-300 hover:bg-white hover:shadow-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {att.status === "correct" ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" /> Správně
                          </span>
                        ) : att.status === "partial" ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                            <AlertTriangle className="h-3 w-3" /> Částečně hotovo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                            <XCircle className="h-3 w-3" /> Chyba
                          </span>
                        )}

                        {q && (
                          <span className="rounded-lg bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                            {q.topic_tag}
                          </span>
                        )}
                        <span className="text-[11px] font-medium text-slate-400">
                          {formatDateTimeCs(att.created_at)}
                        </span>
                      </div>

                      <p className="line-clamp-1 text-sm font-semibold text-slate-800">
                        {q ? q.question_text.replace(/\$+/g, "") : "Úloha"}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {att.canvas_image_url && (
                        <span
                          title="Uložený náčrtek z Plochy na počítání"
                          className="inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-600 border border-indigo-100"
                        >
                          <PenTool className="h-3 w-3" /> Náčrtek
                        </span>
                      )}
                      {att.ai_feedback && (
                        <span
                          title="Uložené AI vysvětlení"
                          className="inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-[11px] font-semibold text-violet-600 border border-violet-100"
                        >
                          <Sparkles className="h-3 w-3" /> AI
                        </span>
                      )}
                      <span className="text-xs font-bold text-indigo-600">Detail →</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* 4. Attempt Detail Modal */}
      {selectedAttempt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-7">
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-semibold text-slate-500">
                  {formatDateTimeCs(selectedAttempt.created_at)}
                </span>
                <h3 className="text-base font-extrabold text-slate-900">
                  {selectedQuestion?.topic_tag || "Detail postupu"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAttempt(null)}
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Zavřít detail"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {selectedQuestion ? (
              <div className="space-y-5">
                <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-900 sm:text-base">
                  <MathText text={selectedQuestion.question_text} />
                  {selectedQuestion.diagram_svg && (
                    <div
                      className="diagram-container mt-3 rounded-xl bg-white p-3 border border-slate-200"
                      dangerouslySetInnerHTML={{ __html: selectedQuestion.diagram_svg }}
                    />
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 p-3.5">
                    <p className="text-xs font-bold uppercase text-slate-400">Tvoje odpověď</p>
                    <p className="mt-1 text-base font-bold text-slate-900">
                      {selectedAttempt.user_answer || "—"}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                    <p className="text-xs font-bold uppercase text-emerald-700">Správná odpověď</p>
                    <p className="mt-1 text-base font-bold text-emerald-900">
                      {selectedQuestion.correct_answer}
                    </p>
                  </div>
                </div>

                {selectedAttempt.canvas_image_url && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-indigo-700">
                      <ImageIcon className="h-4 w-4" />
                      <span>Tvůj náčrtek z Plochy na počítání</span>
                    </div>
                    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-2">
                      <img
                        src={selectedAttempt.canvas_image_url}
                        alt="Uložený náčrtek z Plochy na počítání"
                        className="mx-auto max-h-80 w-auto rounded-xl object-contain"
                      />
                    </div>
                  </div>
                )}

                {selectedAttempt.ai_feedback && (
                  <div className="rounded-2xl border border-violet-200 bg-violet-50/40 p-4">
                    <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase text-violet-700">
                      <Sparkles className="h-4 w-4" />
                      <span>AI rozbor postupu</span>
                    </div>
                    <div className="text-sm text-slate-800">
                      <MathText text={selectedAttempt.ai_feedback} />
                    </div>
                  </div>
                )}

                {selectedQuestion.explanation && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <p className="mb-1.5 text-xs font-bold uppercase text-slate-500">
                      Oficiální postup řešení
                    </p>
                    <div className="text-sm text-slate-800">
                      <MathText text={selectedQuestion.explanation} />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-500">Zadání úlohy se nepodařilo načíst.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
