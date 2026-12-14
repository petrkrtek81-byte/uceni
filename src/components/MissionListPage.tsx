import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  FileText,
  GraduationCap,
  Layers,
  LogIn,
  LogOut,
  Play,
  RotateCcw,
  Sparkles,
  User as UserIcon,
  X,
} from "lucide-react";
import type {
  Mission,
  ProgressEntry,
  Question,
  StudySession,
  Subject,
  SubjectFilter,
  TopicStat,
} from "../types";

interface MissionListPageProps {
  subjectFilter: SubjectFilter;
  onSubjectFilterChange: (filter: SubjectFilter) => void;
  missions: Mission[];
  questions: Question[];
  progressMap: Record<string, ProgressEntry>;
  topicStatsMap: Record<string, TopicStat>;
  latestInProgressSession: StudySession | null;
  onDismissSession: (sessionId: string) => Promise<void>;
  loadingData: boolean;
  dataError: string | null;
  user: User | null;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onResetGuest: () => void;
}

export const MissionListPage: React.FC<MissionListPageProps> = ({
  subjectFilter,
  onSubjectFilterChange,
  missions,
  questions,
  progressMap,
  topicStatsMap,
  latestInProgressSession,
  onDismissSession,
  loadingData,
  dataError,
  user,
  onOpenAuth,
  onSignOut,
  onResetGuest,
}) => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<"adaptive" | "browse">("adaptive");
  const [browseSubject, setBrowseSubject] = useState<Subject>(
    subjectFilter === "cestina" ? "cestina" : "matematika",
  );

  const filteredQuestions = useMemo(
    () =>
      questions.filter(
        (q) => subjectFilter === "oboje" || q.subject === subjectFilter,
      ),
    [questions, subjectFilter],
  );

  const totalSolvedCorrect = useMemo(
    () =>
      filteredQuestions.filter((q) => progressMap[q.id]?.status === "correct").length,
    [filteredQuestions, progressMap],
  );

  const totalWrongFiltered = useMemo(
    () =>
      filteredQuestions.filter((q) => progressMap[q.id]?.status === "wrong").length,
    [filteredQuestions, progressMap],
  );

  // Topics sorted weakest -> strongest for "Jak mi to jde"
  const sortedTopicStats = useMemo(() => {
    return Object.values(topicStatsMap)
      .filter((s) => subjectFilter === "oboje" || s.subject === subjectFilter)
      .filter((s) => s.correct_count + (s.partial_count ?? 0) + s.wrong_count > 0)
      .sort((a, b) => {
        if (a.mastery_score !== b.mastery_score) {
          return a.mastery_score - b.mastery_score;
        }
        return b.wrong_count + (b.partial_count ?? 0) - (a.wrong_count + (a.partial_count ?? 0));
      });
  }, [topicStatsMap, subjectFilter]);

  const weakTopicCount = useMemo(
    () => sortedTopicStats.filter((s) => s.mastery_score < 60).length,
    [sortedTopicStats],
  );

  // Browse tab data
  const browseQuestions = useMemo(
    () => questions.filter((q) => q.subject === browseSubject),
    [questions, browseSubject],
  );

  const browseWrongCount = useMemo(
    () =>
      browseQuestions.filter((q) => progressMap[q.id]?.status === "wrong").length,
    [browseQuestions, progressMap],
  );

  const { topicMissions, examMissions } = useMemo(() => {
    const filtered = missions.filter((m) => m.subject === browseSubject);
    const topics = filtered
      .filter((m) => m.mission_type === "topic")
      .sort((a, b) => a.order_index - b.order_index);
    const exams = filtered
      .filter((m) => m.mission_type === "exam")
      .sort((a, b) => b.title.localeCompare(a.title, "cs"));
    return { topicMissions: topics, examMissions: exams };
  }, [missions, browseSubject]);

  const getMissionStats = (mission: Mission) => {
    const list =
      mission.mission_type === "topic"
        ? browseQuestions.filter((q) => q.topic_tag === mission.title)
        : browseQuestions.filter(
            (q) => q.mission_id === mission.id || q.source_year === mission.title,
          );
    const total = list.length;
    const correct = list.filter((q) => progressMap[q.id]?.status === "correct").length;
    return { total, correct };
  };

  const getScoreStyle = (score: number) => {
    if (score < 50) {
      return {
        badge: "bg-rose-50 text-rose-700 border-rose-200",
        bar: "bg-rose-500",
        label: "Potřebuje trénink",
      };
    }
    if (score <= 80) {
      return {
        badge: "bg-amber-50 text-amber-700 border-amber-200",
        bar: "bg-amber-500",
        label: "Zlepšuješ se",
      };
    }
    return {
      badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
      bar: "bg-emerald-500",
      label: "Silná stránka",
    };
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
                Adaptivní příprava na přijímačky • 100% zdarma
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/profile")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/50 hover:text-indigo-700"
              title="Otevřít profil a historii postupů"
            >
              <UserIcon className="h-3.5 w-3.5" />
              <span>Profil</span>
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 rounded-xl bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 sm:inline-flex">
                  {user.email}
                </span>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Odhlásit</span>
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
        {/* Resume Unfinished Session Banner */}
        {latestInProgressSession && (
          <section className="flex flex-col gap-3 rounded-3xl border border-amber-200 bg-gradient-to-r from-amber-50 via-white to-indigo-50 p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 sm:text-base">
                  Nedokončené procvičování ({latestInProgressSession.current_index + 1}/
                  {latestInProgressSession.question_ids.length})
                </h2>
                <p className="text-xs font-medium text-slate-600">
                  {latestInProgressSession.title || "Rozdělaná relace"} • včetně rozkreslených náčrtků
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onDismissSession(latestInProgressSession.id)}
                title="Zahodit rozdělanou relaci"
                className="rounded-xl border border-slate-200 bg-white p-2.5 text-slate-400 transition hover:border-rose-200 hover:text-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => navigate(`/train/session/${latestInProgressSession.id}`)}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-amber-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-xs transition hover:bg-amber-700 sm:flex-none"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Pokračovat</span>
              </button>
            </div>
          </section>
        )}

        {/* Adaptive Hero CTA */}
        <section className="relative overflow-hidden rounded-3xl border border-indigo-200/70 bg-gradient-to-br from-white via-indigo-50/50 to-violet-50/80 p-6 shadow-sm sm:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100/80 px-3 py-1 text-xs font-bold text-indigo-700">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Chytrý adaptivní trenažér</span>
              </div>
              <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Systém vybírá úlohy přesně pro tebe
              </h2>
              <p className="max-w-xl text-sm leading-relaxed text-slate-600">
                Žádné zdlouhavé hledání v tisících zadání. Trenažér sám namíchá{" "}
                <strong className="text-slate-800">60 % slabých témat a chyb</strong>,{" "}
                <strong className="text-slate-800">25 % nových témat</strong> a{" "}
                <strong className="text-slate-800">15 % opakování</strong>.
              </p>

              {/* Quick Subject Switcher */}
              <div className="inline-grid grid-cols-3 rounded-2xl border border-slate-200/80 bg-white p-1 shadow-2xs">
                <button
                  type="button"
                  onClick={() => onSubjectFilterChange("matematika")}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                    subjectFilter === "matematika"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Calculator className="h-3.5 w-3.5" />
                  <span>Matematika</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSubjectFilterChange("cestina")}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                    subjectFilter === "cestina"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>Český jazyk</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSubjectFilterChange("oboje")}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                    subjectFilter === "oboje"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Obojí</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col items-stretch gap-3 sm:min-w-[260px]">
              <button
                type="button"
                disabled={loadingData || filteredQuestions.length === 0}
                onClick={() => navigate(`/train/adaptive/${subjectFilter}`)}
                className="group flex items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-8 py-4.5 text-base font-extrabold text-white shadow-lg shadow-indigo-500/25 transition hover:-translate-y-0.5 hover:from-indigo-700 hover:to-violet-700 hover:shadow-xl disabled:opacity-50"
              >
                <Play className="h-5 w-5 fill-current transition group-hover:scale-110" />
                <span>Začít se učit</span>
              </button>

              <div className="flex items-center justify-center gap-3 text-xs font-semibold text-slate-600">
                <span>
                  Vyřešeno:{" "}
                  <strong className="text-indigo-700">
                    {totalSolvedCorrect}/{filteredQuestions.length}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  K opravě:{" "}
                  <strong className={totalWrongFiltered > 0 ? "text-rose-600" : "text-emerald-600"}>
                    {totalWrongFiltered}
                  </strong>
                </span>
              </div>
            </div>
          </div>
        </section>

        {dataError && (
          <div className="rounded-3xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
            <strong>Nepodařilo se načíst úlohy ze Supabase:</strong> {dataError}
          </div>
        )}

        {/* Primary View Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-grid grid-cols-2 rounded-2xl border border-slate-200/80 bg-white p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setActiveTab("adaptive")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                activeTab === "adaptive"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <BarChart3 className="h-4 w-4" />
              <span>Jak mi to jde</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("browse")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                activeTab === "browse"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Compass className="h-4 w-4" />
              <span>Procházet témata</span>
            </button>
          </div>

          {weakTopicCount > 0 && activeTab === "adaptive" && (
            <span className="rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 border border-rose-200">
              {weakTopicCount} {weakTopicCount === 1 ? "slabší téma" : weakTopicCount < 5 ? "slabší témata" : "slabších témat"} v prioritě
            </span>
          )}
        </div>

        {/* TAB 1: Jak mi to jde */}
        {activeTab === "adaptive" && (
          <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Jak mi to jde podle témat</h3>
                <p className="text-xs text-slate-500">
                  Seřazeno od nejslabších témat po nejsilnější
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> &lt; 50 %
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> 50–80 %
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> &gt; 80 %
                </span>
              </div>
            </div>

            {loadingData ? (
              <div className="space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-2xl bg-slate-100" />
                ))}
              </div>
            ) : sortedTopicStats.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center">
                <BarChart3 className="mx-auto mb-2 h-8 w-8 text-indigo-400" />
                <p className="text-sm font-bold text-slate-800">
                  Zatím tu nemáš žádné statistiky témat
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Klikni nahoře na <strong>„Začít se učit“</strong> – po každé odpovědi uvidíš, která témata ovládáš a kde je potřeba přidat.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {sortedTopicStats.map((stat) => {
                  const partialCount = stat.partial_count ?? 0;
                  const total = stat.correct_count + partialCount + stat.wrong_count;
                  const pct = Math.round(stat.mastery_score);
                  const style = getScoreStyle(pct);
                  return (
                    <div
                      key={`${stat.subject}::${stat.topic_tag}`}
                      className="rounded-2xl border border-slate-100 bg-slate-50/50 p-3.5 transition hover:bg-white hover:shadow-2xs"
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                              stat.subject === "matematika"
                                ? "bg-indigo-100 text-indigo-700"
                                : "bg-violet-100 text-violet-700"
                            }`}
                          >
                            {stat.subject === "matematika" ? "MAT" : "ČJ"}
                          </span>
                          <span className="truncate text-sm font-bold text-slate-900">
                            {stat.topic_tag}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-slate-500">
                            {stat.correct_count}/{total} napoprvé
                            {partialCount > 0 ? ` • ${partialCount} částečně` : ""}
                          </span>
                          <span
                            className={`rounded-xl border px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${style.badge}`}
                          >
                            {pct} %
                          </span>
                        </div>
                      </div>

                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200/70">
                        <div
                          className={`h-full rounded-full transition-all ${style.bar}`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: Procházet témata a testy */}
        {activeTab === "browse" && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="grid grid-cols-2 rounded-2xl bg-slate-100 p-1 sm:w-72">
                <button
                  type="button"
                  onClick={() => setBrowseSubject("matematika")}
                  className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition ${
                    browseSubject === "matematika"
                      ? "bg-white text-indigo-600 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  <Calculator className="h-4 w-4" />
                  <span>Matematika</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBrowseSubject("cestina")}
                  className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition ${
                    browseSubject === "cestina"
                      ? "bg-white text-indigo-600 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  <BookOpen className="h-4 w-4" />
                  <span>Český jazyk</span>
                </button>
              </div>

              <button
                type="button"
                disabled={browseWrongCount === 0}
                onClick={() => navigate(`/train/mistakes/${browseSubject}`)}
                className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-bold transition ${
                  browseWrongCount > 0
                    ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                    : "border-slate-200 bg-slate-50 text-slate-400 cursor-default"
                }`}
              >
                {browseWrongCount > 0 ? (
                  <AlertCircle className="h-4 w-4" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                )}
                <span>
                  Oprava mých chyb ({browseWrongCount})
                </span>
              </button>
            </div>

            {loadingData ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div
                    key={i}
                    className="h-36 animate-pulse rounded-3xl border border-slate-200/60 bg-white p-5"
                  />
                ))}
              </div>
            ) : (
              <>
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
          </div>
        )}
      </main>
    </div>
  );
};
