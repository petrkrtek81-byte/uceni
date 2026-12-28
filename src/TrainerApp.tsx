import React, { useEffect, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { MissionListPage } from "./components/MissionListPage";
import { ProfilePage } from "./components/ProfilePage";
import { TrainerPage } from "./components/TrainerPage";
import { useProgress } from "./hooks/useProgress";
import { useStudySessions } from "./hooks/useStudySessions";
import { supabase } from "./lib/supabase";
import { userStore } from "./lib/testStore";
import type { Mission, Question, SubjectFilter } from "./types";

/** Původní trenažér po jednotlivých úlohách. Otázky čte ze Supabase. */
const TrainerApp: React.FC<{ onOpenSettings: () => void }> = ({ onOpenSettings }) => {
  const [subjectFilter, setSubjectFilter] = useState<SubjectFilter>("oboje");
  const user = userStore.use();

  const [missions, setMissions] = useState<Mission[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadCatalog() {
      setLoadingData(true);
      setDataError(null);

      try {
        const { data: missionRows, error: mErr } = await supabase
          .from("missions")
          .select("*")
          .order("order_index", { ascending: true });
        if (mErr) throw mErr;

        const allQuestions: Question[] = [];
        const PAGE_SIZE = 1000;
        let offset = 0;
        while (true) {
          const { data: pageRows, error: qErr } = await supabase
            .from("questions")
            .select("*")
            .order("id", { ascending: true })
            .range(offset, offset + PAGE_SIZE - 1);
          if (qErr) throw qErr;
          const batch = (pageRows ?? []) as Question[];
          allQuestions.push(...batch);
          if (batch.length < PAGE_SIZE) break;
          offset += PAGE_SIZE;
        }

        if (cancelled) return;

        setMissions((missionRows ?? []) as Mission[]);
        setQuestions(allQuestions);
      } catch {
        if (!cancelled) {
          setDataError(
            "Otázky pro trénink se nepodařilo načíst z databáze. Připojení zkontroluješ v Nastavení.",
          );
        }
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    }

    loadCatalog();
    return () => {
      cancelled = true;
    };
  }, []);

  const {
    progressMap,
    topicStatsMap,
    attempts,
    saveProgress,
    attachAiFeedbackToAttempt,
    resetAllGuestProgress,
  } = useProgress(user, questions);

  const {
    sessions,
    inProgressSessions,
    latestInProgressSession,
    upsertSession,
    deleteSession,
  } = useStudySessions(user);

  return (
    <div className="legacy min-h-screen">
      <Routes>
        <Route
          index
          element={
            <MissionListPage
              subjectFilter={subjectFilter}
              onSubjectFilterChange={setSubjectFilter}
              missions={missions}
              questions={questions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              latestInProgressSession={latestInProgressSession}
              onDismissSession={deleteSession}
              loadingData={loadingData}
              dataError={dataError}
              user={user}
              onOpenAuth={onOpenSettings}
              onSignOut={() => supabase.auth.signOut()}
              onResetGuest={resetAllGuestProgress}
            />
          }
        />
        <Route
          path="profile"
          element={
            <ProfilePage
              user={user}
              questions={questions}
              attempts={attempts}
              topicStatsMap={topicStatsMap}
              inProgressSessions={inProgressSessions}
              onDeleteSession={deleteSession}
              onOpenAuth={onOpenSettings}
            />
          }
        />
        <Route
          path="train/session/:sessionId"
          element={
            <TrainerPage
              mode="resume"
              missions={missions}
              questions={questions}
              sessions={sessions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              onSaveProgress={saveProgress}
              onAttachAiFeedback={attachAiFeedbackToAttempt}
              onUpsertSession={upsertSession}
            />
          }
        />
        <Route
          path="train/adaptive/:subjectFilter"
          element={
            <TrainerPage
              mode="adaptive"
              missions={missions}
              questions={questions}
              sessions={sessions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              onSaveProgress={saveProgress}
              onAttachAiFeedback={attachAiFeedbackToAttempt}
              onUpsertSession={upsertSession}
            />
          }
        />
        <Route
          path="train/mission/:missionId"
          element={
            <TrainerPage
              mode="mission"
              missions={missions}
              questions={questions}
              sessions={sessions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              onSaveProgress={saveProgress}
              onAttachAiFeedback={attachAiFeedbackToAttempt}
              onUpsertSession={upsertSession}
            />
          }
        />
        <Route
          path="train/mistakes/:subject"
          element={
            <TrainerPage
              mode="mistakes"
              missions={missions}
              questions={questions}
              sessions={sessions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              onSaveProgress={saveProgress}
              onAttachAiFeedback={attachAiFeedbackToAttempt}
              onUpsertSession={upsertSession}
            />
          }
        />
      </Routes>
    </div>
  );
};

export default TrainerApp;
