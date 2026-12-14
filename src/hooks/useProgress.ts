import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  computeMasteryScore,
  deriveTopicStatsFromProgress,
  topicKey,
} from "../lib/adaptive";
import { supabase } from "../lib/supabase";
import type { ProgressEntry, ProgressStatus, Question, TopicStat } from "../types";

const GUEST_PROGRESS_KEY = "cermat_guest_progress_v1";
const GUEST_TOPIC_STATS_KEY = "cermat_guest_topic_stats_v1";

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function useProgress(user: User | null, questions: Question[]) {
  const [progressMap, setProgressMap] = useState<Record<string, ProgressEntry>>(() =>
    loadJsonStorage<Record<string, ProgressEntry>>(GUEST_PROGRESS_KEY, {}),
  );
  const [topicStatsMap, setTopicStatsMap] = useState<Record<string, TopicStat>>(() =>
    loadJsonStorage<Record<string, TopicStat>>(GUEST_TOPIC_STATS_KEY, {}),
  );
  const [loadingProgress, setLoadingProgress] = useState(false);

  useEffect(() => {
    if (!user) {
      setProgressMap(loadJsonStorage<Record<string, ProgressEntry>>(GUEST_PROGRESS_KEY, {}));
      setTopicStatsMap(loadJsonStorage<Record<string, TopicStat>>(GUEST_TOPIC_STATS_KEY, {}));
      return;
    }

    let cancelled = false;
    setLoadingProgress(true);
    Promise.all([
      supabase
        .from("user_progress")
        .select("question_id, status, user_answer, updated_at")
        .eq("user_id", user.id),
      supabase
        .from("topic_stats")
        .select(
          "subject, topic_tag, correct_count, partial_count, wrong_count, mastery_score, last_practiced_at",
        )
        .eq("user_id", user.id),
    ]).then(([progRes, statsRes]) => {
      if (cancelled) return;
      setLoadingProgress(false);

      if (!progRes.error && progRes.data) {
        const nextProg: Record<string, ProgressEntry> = {};
        for (const row of progRes.data) {
          nextProg[row.question_id] = {
            question_id: row.question_id,
            status: row.status as ProgressStatus,
            user_answer: row.user_answer,
            updated_at: row.updated_at,
          };
        }
        setProgressMap(nextProg);
      }

      if (!statsRes.error && statsRes.data) {
        const nextStats: Record<string, TopicStat> = {};
        for (const row of statsRes.data) {
          const subj = row.subject === "cestina" ? "cestina" : "matematika";
          nextStats[topicKey(subj, row.topic_tag)] = {
            subject: subj,
            topic_tag: row.topic_tag,
            correct_count: row.correct_count ?? 0,
            partial_count: row.partial_count ?? 0,
            wrong_count: row.wrong_count ?? 0,
            mastery_score: Number(row.mastery_score ?? 0),
            last_practiced_at: row.last_practiced_at,
          };
        }
        setTopicStatsMap(nextStats);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (
      questions.length === 0 ||
      Object.keys(progressMap).length === 0 ||
      Object.keys(topicStatsMap).length > 0
    ) {
      return;
    }

    const derived = deriveTopicStatsFromProgress(questions, progressMap);
    if (Object.keys(derived).length === 0) return;

    setTopicStatsMap(derived);
    if (!user) {
      try {
        localStorage.setItem(GUEST_TOPIC_STATS_KEY, JSON.stringify(derived));
      } catch {
        // ignore storage quota errors
      }
    } else {
      const rows = Object.values(derived).map((s) => ({
        user_id: user.id,
        ...s,
      }));
      supabase
        .from("topic_stats")
        .upsert(rows, { onConflict: "user_id,subject,topic_tag" })
        .then(() => {});
    }
  }, [questions, progressMap, topicStatsMap, user]);

  const saveProgress = useCallback(
    async (question: Question, status: ProgressStatus, userAnswer: string | null) => {
      const now = new Date().toISOString();
      const entry: ProgressEntry = {
        question_id: question.id,
        status,
        user_answer: userAnswer,
        updated_at: now,
      };

      setProgressMap((prev) => {
        const next = { ...prev, [question.id]: entry };
        if (!user) {
          try {
            localStorage.setItem(GUEST_PROGRESS_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
        }
        return next;
      });

      let updatedStat: TopicStat | null = null;
      if (status === "correct" || status === "partial" || status === "wrong") {
        const key = topicKey(question.subject, question.topic_tag);
        setTopicStatsMap((prev) => {
          const cur = prev[key] ?? {
            subject: question.subject,
            topic_tag: question.topic_tag,
            correct_count: 0,
            partial_count: 0,
            wrong_count: 0,
            mastery_score: 0,
            last_practiced_at: now,
          };
          const correct_count = (cur.correct_count ?? 0) + (status === "correct" ? 1 : 0);
          const partial_count = (cur.partial_count ?? 0) + (status === "partial" ? 1 : 0);
          const wrong_count = (cur.wrong_count ?? 0) + (status === "wrong" ? 1 : 0);
          const mastery_score = computeMasteryScore(correct_count, partial_count, wrong_count);

          updatedStat = {
            subject: question.subject,
            topic_tag: question.topic_tag,
            correct_count,
            partial_count,
            wrong_count,
            mastery_score,
            last_practiced_at: now,
          };

          const next = { ...prev, [key]: updatedStat };
          if (!user) {
            try {
              localStorage.setItem(GUEST_TOPIC_STATS_KEY, JSON.stringify(next));
            } catch {
              // ignore
            }
          }
          return next;
        });
      }

      if (user) {
        await supabase.from("user_progress").upsert(
          {
            user_id: user.id,
            question_id: question.id,
            status,
            user_answer: userAnswer,
            updated_at: now,
          },
          { onConflict: "user_id,question_id" },
        );

        if (updatedStat) {
          const statRow: TopicStat = updatedStat;
          await supabase.from("topic_stats").upsert(
            {
              user_id: user.id,
              subject: statRow.subject,
              topic_tag: statRow.topic_tag,
              correct_count: statRow.correct_count,
              partial_count: statRow.partial_count,
              wrong_count: statRow.wrong_count,
              mastery_score: statRow.mastery_score,
              last_practiced_at: statRow.last_practiced_at,
            },
            { onConflict: "user_id,subject,topic_tag" },
          );
        }
      }
    },
    [user],
  );

  const resetAllGuestProgress = useCallback(() => {
    if (!user) {
      localStorage.removeItem(GUEST_PROGRESS_KEY);
      localStorage.removeItem(GUEST_TOPIC_STATS_KEY);
      setProgressMap({});
      setTopicStatsMap({});
    }
  }, [user]);

  return {
    progressMap,
    topicStatsMap,
    loadingProgress,
    saveProgress,
    resetAllGuestProgress,
  };
}
