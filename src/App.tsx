import React, { useEffect, useState } from "react";
import { HashRouter, Route, Routes } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import { AuthModal } from "./components/AuthModal";
import { MissionListPage } from "./components/MissionListPage";
import { TrainerPage } from "./components/TrainerPage";
import { useProgress } from "./hooks/useProgress";
import { supabase } from "./lib/supabase";
import type { Mission, Question, SubjectFilter } from "./types";

export const App: React.FC = () => {
  const [subjectFilter, setSubjectFilter] = useState<SubjectFilter>("oboje");
  const [user, setUser] = useState<User | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [missions, setMissions] = useState<Mission[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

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

        // PostgREST limits each request to 1000 rows by default; paginate to fetch all questions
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
      } catch (err) {
        if (!cancelled) {
          setDataError(
            err instanceof Error ? err.message : "Chyba při načítání dat ze Supabase.",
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

  const { progressMap, topicStatsMap, saveProgress, resetAllGuestProgress } = useProgress(
    user,
    questions,
  );

  return (
    <HashRouter>
      <Routes>
        <Route
          path="/"
          element={
            <MissionListPage
              subjectFilter={subjectFilter}
              onSubjectFilterChange={setSubjectFilter}
              missions={missions}
              questions={questions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              loadingData={loadingData}
              dataError={dataError}
              user={user}
              onOpenAuth={() => setAuthOpen(true)}
              onSignOut={() => supabase.auth.signOut()}
              onResetGuest={resetAllGuestProgress}
            />
          }
        />
        <Route
          path="/train/adaptive/:subjectFilter"
          element={
            <TrainerPage
              mode="adaptive"
              missions={missions}
              questions={questions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              onSaveProgress={saveProgress}
            />
          }
        />
        <Route
          path="/train/mission/:missionId"
          element={
            <TrainerPage
              mode="mission"
              missions={missions}
              questions={questions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              onSaveProgress={saveProgress}
            />
          }
        />
        <Route
          path="/train/mistakes/:subject"
          element={
            <TrainerPage
              mode="mistakes"
              missions={missions}
              questions={questions}
              progressMap={progressMap}
              topicStatsMap={topicStatsMap}
              onSaveProgress={saveProgress}
            />
          }
        />
      </Routes>

      <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} />
    </HashRouter>
  );
};

export default App;
