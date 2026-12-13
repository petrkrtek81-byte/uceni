import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import {
  AlertCircle,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronRight,
  FileText,
  GraduationCap,
  LogIn,
  LogOut,
  RotateCcw,
  Sparkles,
  User as UserIcon,
} from "lucide-react";
import type { Mission, ProgressEntry, Question, Subject } from "../types";

interface MissionListPageProps {
  subject: Subject;
  onSubjectChange: (subject: Subject) => void;
  missions: Mission[];
  questions: Question[];
  progressMap: Record<string, ProgressEntry>;
  loadingData: boolean;
  dataError: string | null;
  user: User | null;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onResetGuest: () => void;
}

export const MissionListPage: React.FC<MissionListPageProps> = ({
  subject,
  onSubjectChange,
  missions,
  questions,
  progressMap,
  loadingData,
  dataError,
  user,
  onOpenAuth,
  onSignOut,
  onResetGuest,
}) => {
  const navigate = useNavigate();

  const subjectQuestions = useMemo(
    () => questions.filter((q) => q.subject === subject),
    [questions, subject],
  );

  const wrongQuestionsCount = useMemo(
    () =>
      subjectQuestions.filter((q) => progressMap[q.id]?.status === "wrong").length,
    [subjectQuestions, progressMap],
  );

  const totalCorrectCount = useMemo(
    () =>
      subjectQuestions.filter((q) => progressMap[q.id]?.status === "correct").length,
    [subjectQuestions, progressMap],
  );

  const { topicMissions, examMissions } = useMemo(() => {
    const filtered = missions.filter((m) => m.subject === subject);
    const topics = filtered
      .filter((m) => m.mission_type === "topic")
      .sort((a, b) => a.order_index - b.order_index);
    const exams = filtered
      .filter((m) => m.mission_type === "exam")
      .sort((a, b) => b.title.localeCompare(a.title, "cs"));
    return { topicMissions: topics, examMissions: exams };
  }, [missions, subject]);

  const getMissionStats = (mission: Mission) => {
    const list =
      mission.mission_type === "topic"
        ? subjectQuestions.filter((q) => q.topic_tag === mission.title)
        : subjectQuestions.filter(
            (q) => q.mission_id === mission.id || q.source_year === mission.title,
          );
    const total = list.length;
    const correct = list.filter((q) => progressMap[q.id]?.status === "correct").length;
    const wrong = list.filter((q) => progressMap[q.id]?.status === "wrong").length;
    return { total, correct, wrong };
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-slate-900 sm:text-lg">
                CERMAT Trenažér
              </h1>
              <p className="text-xs font-medium text-slate-500">
                Příprava na přijímačky • 100% zdarma
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 rounded-xl bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 sm:inline-flex">
                  <UserIcon className="h-3.5 w-3.5" />
                  {user.email}
                </span>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Odhlásit</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="hidden rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-600 sm:inline-block">
                  Režim Host
                </span>
                {Object.keys(progressMap).length > 0 && (
                  <button
                    type="button"
                    onClick={onResetGuest}
                    title="Smazat lokální postup"
                    className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>Přihlásit se</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 pt-6 sm:px-6">
        {/* Hero + Subject Switcher */}
        <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700">
                <Sparkles className="h-3.5 w-3.5" />
                <span>S kreslicí plochou & AI kontrolou postupu</span>
              </div>
              <h2 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
                Vyber si předmět a pusť se do tréninku
              </h2>
              <p className="text-sm text-slate-600">
                Vyřešeno správně:{" "}
                <strong className="text-indigo-600">
                  {totalCorrectCount} / {subjectQuestions.length}
                </strong>{" "}
                úloh
              </p>
            </div>

            <div className="grid grid-cols-2 rounded-2xl bg-slate-100 p-1.5 sm:w-80">
              <button
                type="button"
                onClick={() => onSubjectChange("matematika")}
                className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                  subject === "matematika"
                    ? "bg-white text-indigo-600 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Calculator className="h-4 w-4" />
                <span>Matematika</span>
              </button>
              <button
                type="button"
                onClick={() => onSubjectChange("cestina")}
                className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                  subject === "cestina"
                    ? "bg-white text-indigo-600 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <BookOpen className="h-4 w-4" />
                <span>Český jazyk</span>
              </button>
            </div>
          </div>
        </section>

        {/* Mistake Repair Banner */}
        <section>
          <button
            type="button"
            disabled={wrongQuestionsCount === 0}
            onClick={() => navigate(`/train/mistakes/${subject}`)}
            className={`group flex w-full items-center justify-between rounded-3xl border p-5 text-left shadow-xs transition ${
              wrongQuestionsCount > 0
                ? "border-rose-200 bg-gradient-to-r from-rose-50 via-white to-amber-50 hover:border-rose-300 hover:shadow-md"
                : "border-slate-200/80 bg-white opacity-75 cursor-default"
            }`}
          >
            <div className="flex items-center gap-4">
              <div
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                  wrongQuestionsCount > 0
                    ? "bg-rose-100 text-rose-600"
                    : "bg-emerald-50 text-emerald-600"
                }`}
              >
                {wrongQuestionsCount > 0 ? (
                  <AlertCircle className="h-6 w-6" />
                ) : (
                  <CheckCircle2 className="h-6 w-6" />
                )}
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Oprava mých chyb</h3>
                <p className="text-sm text-slate-600">
                  {wrongQuestionsCount > 0
                    ? `Máš ${wrongQuestionsCount} úloh k opravení. Pojď si je projít znovu!`
                    : "Zatím nemáš žádné nesplněné chyby v tomto předmětu."}
                </p>
              </div>
            </div>
            {wrongQuestionsCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-2xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition group-hover:bg-rose-700">
                <span>Opravit</span>
                <ChevronRight className="h-4 w-4" />
              </span>
            )}
          </button>
        </section>

        {dataError && (
          <div className="rounded-3xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
            <strong>Nepodařilo se načíst úlohy ze Supabase:</strong> {dataError}
          </div>
        )}

        {loadingData ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="h-36 animate-pulse rounded-3xl border border-slate-200/60 bg-white p-5"
              />
            ))}
          </div>
        ) : subjectQuestions.length === 0 ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xs">
            <p className="text-base font-semibold text-slate-800">
              Pro tento předmět zatím nejsou v databázi žádné úlohy.
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Spusť importní skript po vygenerování souboru <code>cermat_questions.json</code>.
            </p>
          </div>
        ) : (
          <>
            {/* Topic Missions */}
            {topicMissions.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Procvičování podle témat
                  </h3>
                  <span className="text-xs font-semibold text-slate-500">
                    {topicMissions.length} témat
                  </span>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {topicMissions.map((mission) => {
                    const stats = getMissionStats(mission);
                    if (stats.total === 0) return null;
                    const pct = Math.round((stats.correct / stats.total) * 100);
                    return (
                      <button
                        key={mission.id}
                        type="button"
                        onClick={() => navigate(`/train/mission/${mission.id}`)}
                        className="group flex flex-col justify-between rounded-3xl border border-slate-200/80 bg-white p-5 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md"
                      >
                        <div>
                          <div className="mb-3 flex items-center justify-between">
                            <span className="rounded-xl bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">
                              Téma
                            </span>
                            <span className="text-xs font-semibold text-slate-500">
                              {stats.correct}/{stats.total} úloh
                            </span>
                          </div>
                          <h4 className="text-base font-bold text-slate-900 group-hover:text-indigo-700">
                            {mission.title}
                          </h4>
                        </div>

                        <div className="mt-4 space-y-2">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                            <span>{pct}% hotovo</span>
                            <span className="inline-flex items-center text-indigo-600">
                              Spustit <ChevronRight className="h-3.5 w-3.5" />
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Full Past Exams */}
            {examMissions.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Celé testy z minulých let
                  </h3>
                  <span className="text-xs font-semibold text-slate-500">
                    {examMissions.length} testů
                  </span>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {examMissions.map((mission) => {
                    const stats = getMissionStats(mission);
                    if (stats.total === 0) return null;
                    const pct = Math.round((stats.correct / stats.total) * 100);
                    return (
                      <button
                        key={mission.id}
                        type="button"
                        onClick={() => navigate(`/train/mission/${mission.id}`)}
                        className="group flex flex-col justify-between rounded-3xl border border-slate-200/80 bg-white p-5 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-md"
                      >
                        <div>
                          <div className="mb-3 flex items-center justify-between">
                            <span className="inline-flex items-center gap-1 rounded-xl bg-violet-50 px-2.5 py-1 text-xs font-bold text-violet-700">
                              <FileText className="h-3 w-3" />
                              Test
                            </span>
                            <span className="text-xs font-semibold text-slate-500">
                              {stats.correct}/{stats.total} úloh
                            </span>
                          </div>
                          <h4 className="text-base font-bold text-slate-900 group-hover:text-violet-700">
                            {mission.title}
                          </h4>
                          {mission.description && (
                            <p className="mt-1 line-clamp-2 text-xs text-slate-500">
                              {mission.description}
                            </p>
                          )}
                        </div>

                        <div className="mt-4 space-y-2">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                            <span>{pct}% hotovo</span>
                            <span className="inline-flex items-center text-violet-600">
                              Spustit <ChevronRight className="h-3.5 w-3.5" />
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
};
