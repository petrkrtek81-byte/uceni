import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import type { ProgressEntry, ProgressStatus } from "../types";

const GUEST_STORAGE_KEY = "cermat_guest_progress_v1";

function loadGuestProgress(): Record<string, ProgressEntry> {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ProgressEntry>) : {};
  } catch {
    return {};
  }
}

export function useProgress(user: User | null) {
  const [progressMap, setProgressMap] = useState<Record<string, ProgressEntry>>(() =>
    loadGuestProgress(),
  );
  const [loadingProgress, setLoadingProgress] = useState(false);

  useEffect(() => {
    if (!user) {
      setProgressMap(loadGuestProgress());
      return;
    }

    let cancelled = false;
    setLoadingProgress(true);
    supabase
      .from("user_progress")
      .select("question_id, status, user_answer, updated_at")
      .eq("user_id", user.id)
      .then(({ data, error }) => {
        if (cancelled) return;
        setLoadingProgress(false);
        if (!error && data) {
          const next: Record<string, ProgressEntry> = {};
          for (const row of data) {
            next[row.question_id] = {
              question_id: row.question_id,
              status: row.status as ProgressStatus,
              user_answer: row.user_answer,
              updated_at: row.updated_at,
            };
          }
          setProgressMap(next);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  const saveProgress = useCallback(
    async (questionId: string, status: ProgressStatus, userAnswer: string | null) => {
      const entry: ProgressEntry = {
        question_id: questionId,
        status,
        user_answer: userAnswer,
        updated_at: new Date().toISOString(),
      };

      setProgressMap((prev) => {
        const next = { ...prev, [questionId]: entry };
        if (!user) {
          try {
            localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore storage quota errors
          }
        }
        return next;
      });

      if (user) {
        await supabase.from("user_progress").upsert(
          {
            user_id: user.id,
            question_id: questionId,
            status,
            user_answer: userAnswer,
            updated_at: entry.updated_at,
          },
          { onConflict: "user_id,question_id" },
        );
      }
    },
    [user],
  );

  const resetAllGuestProgress = useCallback(() => {
    if (!user) {
      localStorage.removeItem(GUEST_STORAGE_KEY);
      setProgressMap({});
    }
  }, [user]);

  return { progressMap, loadingProgress, saveProgress, resetAllGuestProgress };
}
