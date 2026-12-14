import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  computeMasteryScore,
  deriveTopicStatsFromProgress,
  topicKey,
} from "../lib/adaptive";
import {
  renderStrokesToCompressedDataUrl,
  renderStrokesToPngBlob,
} from "../lib/canvasExport";
import { supabase } from "../lib/supabase";
import type {
  ProgressEntry,
  ProgressStatus,
  Question,
  Stroke,
  TopicStat,
  UserAttempt,
} from "../types";

const GUEST_PROGRESS_KEY = "cermat_guest_progress_v1";
const GUEST_TOPIC_STATS_KEY = "cermat_guest_topic_stats_v1";
const GUEST_ATTEMPTS_KEY = "cermat_guest_attempts_v1";

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveGuestAttemptsSafe(list: UserAttempt[]) {
  const capped = list.slice(0, 250);
  try {
    localStorage.setItem(GUEST_ATTEMPTS_KEY, JSON.stringify(capped));
  } catch {
    // If localStorage quota is tight because of older base64 images, strip oldest images first
    const trimmed = capped.map((a, idx) =>
      idx >= 40 ? { ...a, canvas_image_url: null } : a,
    );
    try {
      localStorage.setItem(GUEST_ATTEMPTS_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
  }
}

export function useProgress(user: User | null, questions: Question[]) {
  const [progressMap, setProgressMap] = useState<Record<string, ProgressEntry>>(() =>
    loadJsonStorage<Record<string, ProgressEntry>>(GUEST_PROGRESS_KEY, {}),
  );
  const [topicStatsMap, setTopicStatsMap] = useState<Record<string, TopicStat>>(() =>
    loadJsonStorage<Record<string, TopicStat>>(GUEST_TOPIC_STATS_KEY, {}),
  );
  const [attempts, setAttempts] = useState<UserAttempt[]>(() =>
    loadJsonStorage<UserAttempt[]>(GUEST_ATTEMPTS_KEY, []),
  );
  const [loadingProgress, setLoadingProgress] = useState(false);

  useEffect(() => {
    if (!user) {
      setProgressMap(loadJsonStorage<Record<string, ProgressEntry>>(GUEST_PROGRESS_KEY, {}));
      setTopicStatsMap(loadJsonStorage<Record<string, TopicStat>>(GUEST_TOPIC_STATS_KEY, {}));
      setAttempts(loadJsonStorage<UserAttempt[]>(GUEST_ATTEMPTS_KEY, []));
      return;
    }

    let cancelled = false;
    setLoadingProgress(true);
    Promise.all([
      supabase
        .from("user_progress")
        .select(
          "question_id, status, user_answer, canvas_image_url, ai_feedback, created_at, updated_at",
        )
        .eq("user_id", user.id),
      supabase
        .from("topic_stats")
        .select(
          "subject, topic_tag, correct_count, partial_count, wrong_count, mastery_score, last_practiced_at",
        )
        .eq("user_id", user.id),
      supabase
        .from("user_attempts")
        .select(
          "id, question_id, session_id, user_answer, status, canvas_image_url, ai_feedback, created_at",
        )
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(500),
    ]).then(([progRes, statsRes, attRes]) => {
      if (cancelled) return;
      setLoadingProgress(false);

      if (!progRes.error && progRes.data) {
        const nextProg: Record<string, ProgressEntry> = {};
        for (const row of progRes.data) {
          nextProg[row.question_id] = {
            question_id: row.question_id,
            status: row.status as ProgressStatus,
            user_answer: row.user_answer,
            canvas_image_url: row.canvas_image_url ?? null,
            ai_feedback: row.ai_feedback ?? null,
            created_at: row.created_at,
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

      if (!attRes.error && attRes.data) {
        setAttempts(
          attRes.data.map((row) => ({
            id: row.id,
            question_id: row.question_id,
            session_id: row.session_id,
            user_answer: row.user_answer,
            status: row.status as "correct" | "partial" | "wrong",
            canvas_image_url: row.canvas_image_url ?? null,
            ai_feedback: row.ai_feedback ?? null,
            created_at: row.created_at,
          })),
        );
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
        // ignore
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

  const uploadOrCompressCanvas = useCallback(
    async (questionId: string, strokes?: Stroke[]): Promise<string | null> => {
      if (!strokes || strokes.length === 0) return null;

      if (user) {
        try {
          const blob = await renderStrokesToPngBlob(strokes);
          if (blob) {
            const filePath = `${user.id}/${questionId}_${Date.now()}.png`;
            const { error: uploadErr } = await supabase.storage
              .from("user-canvases")
              .upload(filePath, blob, { contentType: "image/png", upsert: false });
            if (!uploadErr) {
              const { data } = supabase.storage
                .from("user-canvases")
                .getPublicUrl(filePath);
              if (data?.publicUrl) return data.publicUrl;
            }
          }
        } catch {
          // fall back to compressed data url
        }
      }

      return renderStrokesToCompressedDataUrl(strokes);
    },
    [user],
  );

  const saveProgress = useCallback(
    async (
      question: Question,
      status: ProgressStatus,
      userAnswer: string | null,
      extra?: {
        sessionId?: string | null;
        strokes?: Stroke[];
        aiFeedback?: string | null;
      },
    ): Promise<string | null> => {
      const now = new Date().toISOString();
      const attemptId = crypto.randomUUID();
      const canvasUrl = await uploadOrCompressCanvas(question.id, extra?.strokes);
      const aiFeedback = extra?.aiFeedback ?? null;

      const entry: ProgressEntry = {
        question_id: question.id,
        status,
        user_answer: userAnswer,
        canvas_image_url: canvasUrl,
        ai_feedback: aiFeedback,
        created_at: now,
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

      let attemptSaved: UserAttempt | null = null;
      if (status === "correct" || status === "partial" || status === "wrong") {
        attemptSaved = {
          id: attemptId,
          question_id: question.id,
          session_id: extra?.sessionId ?? null,
          user_answer: userAnswer,
          status,
          canvas_image_url: canvasUrl,
          ai_feedback: aiFeedback,
          created_at: now,
        };

        setAttempts((prev) => {
          const next = [attemptSaved!, ...prev];
          if (!user) saveGuestAttemptsSafe(next);
          return next;
        });
      }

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
            canvas_image_url: canvasUrl,
            ai_feedback: aiFeedback,
            created_at: now,
            updated_at: now,
          },
          { onConflict: "user_id,question_id" },
        );

        if (attemptSaved) {
          await supabase.from("user_attempts").insert({
            id: attemptSaved.id,
            user_id: user.id,
            question_id: attemptSaved.question_id,
            session_id: attemptSaved.session_id,
            user_answer: attemptSaved.user_answer,
            status: attemptSaved.status,
            canvas_image_url: attemptSaved.canvas_image_url,
            ai_feedback: attemptSaved.ai_feedback,
            created_at: attemptSaved.created_at,
          });
        }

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

      return attemptId;
    },
    [user, uploadOrCompressCanvas],
  );

  const attachAiFeedbackToAttempt = useCallback(
    async (
      attemptId: string | null,
      questionId: string,
      aiFeedback: string,
      strokes?: Stroke[],
    ) => {
      const canvasUrl =
        strokes && strokes.length > 0
          ? await uploadOrCompressCanvas(questionId, strokes)
          : null;

      setProgressMap((prev) => {
        const existing = prev[questionId];
        if (!existing) return prev;
        const next = {
          ...prev,
          [questionId]: {
            ...existing,
            ai_feedback: aiFeedback,
            canvas_image_url: existing.canvas_image_url || canvasUrl,
          },
        };
        if (!user) {
          try {
            localStorage.setItem(GUEST_PROGRESS_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
        }
        return next;
      });

      if (attemptId) {
        setAttempts((prev) => {
          const next = prev.map((a) =>
            a.id === attemptId
              ? {
                  ...a,
                  ai_feedback: aiFeedback,
                  canvas_image_url: a.canvas_image_url || canvasUrl,
                }
              : a,
          );
          if (!user) saveGuestAttemptsSafe(next);
          return next;
        });
      }

      if (user) {
        const updatePayload: Record<string, string> = { ai_feedback: aiFeedback };
        if (canvasUrl) updatePayload.canvas_image_url = canvasUrl;

        await supabase
          .from("user_progress")
          .update(updatePayload)
          .eq("user_id", user.id)
          .eq("question_id", questionId);

        if (attemptId) {
          await supabase
            .from("user_attempts")
            .update(updatePayload)
            .eq("user_id", user.id)
            .eq("id", attemptId);
        }
      }
    },
    [user, uploadOrCompressCanvas],
  );

  const resetAllGuestProgress = useCallback(() => {
    if (!user) {
      localStorage.removeItem(GUEST_PROGRESS_KEY);
      localStorage.removeItem(GUEST_TOPIC_STATS_KEY);
      localStorage.removeItem(GUEST_ATTEMPTS_KEY);
      setProgressMap({});
      setTopicStatsMap({});
      setAttempts([]);
    }
  }, [user]);

  return {
    progressMap,
    topicStatsMap,
    attempts,
    loadingProgress,
    saveProgress,
    attachAiFeedbackToAttempt,
    resetAllGuestProgress,
  };
}
