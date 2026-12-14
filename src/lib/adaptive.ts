import type {
  AdaptiveItem,
  ProgressEntry,
  Question,
  Subject,
  SubjectFilter,
  TopicStat,
} from "../types";

export function topicKey(subject: Subject, topicTag: string): string {
  return `${subject}::${topicTag}`;
}

export function computeMasteryScore(
  correctCount: number,
  partialCount: number,
  wrongCount: number,
): number {
  const total = correctCount + partialCount + wrongCount;
  if (total <= 0) return 0;
  // Partial solutions earn 1/3 credit so a topic never hits 100% until solved cleanly on first try
  const weighted = correctCount + partialCount / 3;
  return Math.round((weighted / total) * 1000) / 10;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function deriveTopicStatsFromProgress(
  questions: Question[],
  progressMap: Record<string, ProgressEntry>,
): Record<string, TopicStat> {
  const byId = new Map<string, Question>();
  for (const q of questions) {
    byId.set(q.id, q);
  }

  const stats: Record<string, TopicStat> = {};
  for (const entry of Object.values(progressMap)) {
    if (entry.status !== "correct" && entry.status !== "partial" && entry.status !== "wrong") {
      continue;
    }
    const q = byId.get(entry.question_id);
    if (!q) continue;

    const key = topicKey(q.subject, q.topic_tag);
    const cur = stats[key] ?? {
      subject: q.subject,
      topic_tag: q.topic_tag,
      correct_count: 0,
      partial_count: 0,
      wrong_count: 0,
      mastery_score: 0,
      last_practiced_at: entry.updated_at,
    };

    if (entry.status === "correct") cur.correct_count += 1;
    else if (entry.status === "partial") cur.partial_count += 1;
    else cur.wrong_count += 1;

    cur.mastery_score = computeMasteryScore(
      cur.correct_count,
      cur.partial_count,
      cur.wrong_count,
    );
    if (entry.updated_at > cur.last_practiced_at) {
      cur.last_practiced_at = entry.updated_at;
    }
    stats[key] = cur;
  }

  return stats;
}

export function pickSimilarQuestion(params: {
  questions: Question[];
  currentQuestion: Question;
  excludeIds?: Set<string>;
  progressMap: Record<string, ProgressEntry>;
}): Question | null {
  const { questions, currentQuestion, excludeIds = new Set<string>(), progressMap } = params;

  const sameTopic = questions.filter(
    (q) =>
      q.id !== currentQuestion.id &&
      q.subject === currentQuestion.subject &&
      q.topic_tag === currentQuestion.topic_tag,
  );
  if (sameTopic.length === 0) return null;

  const targetLen = currentQuestion.question_text.length;

  const scored = sameTopic.map((q) => {
    let priority = 0;
    if (!excludeIds.has(q.id)) priority += 100;
    const status = progressMap[q.id]?.status;
    if (!status) priority += 40;
    else if (status === "wrong") priority += 30;
    else if (status === "partial") priority += 20;

    if (q.answer_type === currentQuestion.answer_type) priority += 15;
    const lenDiff = Math.abs(q.question_text.length - targetLen);
    priority -= Math.min(10, Math.floor(lenDiff / 40));

    return { q, score: priority + Math.random() * 5 };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.q ?? null;
}

export function buildAdaptiveBatch(params: {
  questions: Question[];
  progressMap: Record<string, ProgressEntry>;
  topicStatsMap: Record<string, TopicStat>;
  subjectFilter: SubjectFilter;
  batchSize?: number;
  excludeLastId?: string | null;
  recentIds?: Set<string>;
}): AdaptiveItem[] {
  const {
    questions,
    progressMap,
    topicStatsMap,
    subjectFilter,
    batchSize = 15,
    excludeLastId = null,
    recentIds = new Set<string>(),
  } = params;

  const pool = questions.filter(
    (q) => subjectFilter === "oboje" || q.subject === subjectFilter,
  );
  if (pool.length === 0) return [];

  const targetCount = Math.min(batchSize, pool.length);
  const weakTarget = Math.round(targetCount * 0.6);
  const newTarget = Math.round(targetCount * 0.25);
  const reviewTarget = Math.max(0, targetCount - weakTarget - newTarget);

  const questionsByTopic = new Map<string, Question[]>();
  for (const q of pool) {
    const key = topicKey(q.subject, q.topic_tag);
    const list = questionsByTopic.get(key) ?? [];
    list.push(q);
    questionsByTopic.set(key, list);
  }

  const unseenTopics: string[] = [];
  const practicedTopics: Array<{ key: string; stat: TopicStat }> = [];

  for (const key of questionsByTopic.keys()) {
    const stat = topicStatsMap[key];
    if (!stat || stat.correct_count + stat.partial_count + stat.wrong_count === 0) {
      unseenTopics.push(key);
    } else {
      practicedTopics.push({ key, stat });
    }
  }

  practicedTopics.sort((a, b) => {
    if (a.stat.mastery_score !== b.stat.mastery_score) {
      return a.stat.mastery_score - b.stat.mastery_score;
    }
    return b.stat.wrong_count + b.stat.partial_count - (a.stat.wrong_count + a.stat.partial_count);
  });

  // Any topic under 85% mastery stays in weak/reinforcement priority
  const weakTopics = practicedTopics
    .filter((t) => t.stat.mastery_score < 85 || t.stat.partial_count > 0 || t.stat.wrong_count > 0)
    .map((t) => t.key);
  if (weakTopics.length === 0 && practicedTopics.length > 0) {
    const half = Math.max(1, Math.ceil(practicedTopics.length / 2));
    weakTopics.push(...practicedTopics.slice(0, half).map((t) => t.key));
  }

  const strongTopics = practicedTopics
    .filter((t) => t.stat.mastery_score >= 85)
    .map((t) => t.key);
  if (strongTopics.length === 0 && practicedTopics.length > 1) {
    const half = Math.floor(practicedTopics.length / 2);
    strongTopics.push(...practicedTopics.slice(half).map((t) => t.key));
  }

  const pickedIds = new Set<string>();
  const isAvailable = (q: Question) => !pickedIds.has(q.id) && !recentIds.has(q.id);

  // 1. Weak bucket (60%): wrong first, then partial, then unattempted in weak topics
  const weakItems: AdaptiveItem[] = [];
  const retryablePool = shuffle(
    pool.filter(
      (q) =>
        isAvailable(q) &&
        (progressMap[q.id]?.status === "wrong" || progressMap[q.id]?.status === "partial"),
    ),
  ).sort((a, b) => {
    const sa = progressMap[a.id]?.status === "wrong" ? 0 : 1;
    const sb = progressMap[b.id]?.status === "wrong" ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const ma = topicStatsMap[topicKey(a.subject, a.topic_tag)]?.mastery_score ?? 50;
    const mb = topicStatsMap[topicKey(b.subject, b.topic_tag)]?.mastery_score ?? 50;
    return ma - mb;
  });

  for (const q of retryablePool) {
    if (weakItems.length >= weakTarget) break;
    pickedIds.add(q.id);
    weakItems.push({ question: q, bucket: "weak" });
  }

  if (weakItems.length < weakTarget && weakTopics.length > 0) {
    const weakTopicSet = new Set(weakTopics);
    const unattemptedWeak = shuffle(
      pool.filter(
        (q) =>
          isAvailable(q) &&
          weakTopicSet.has(topicKey(q.subject, q.topic_tag)) &&
          !progressMap[q.id],
      ),
    ).sort((a, b) => {
      const ma = topicStatsMap[topicKey(a.subject, a.topic_tag)]?.mastery_score ?? 50;
      const mb = topicStatsMap[topicKey(b.subject, b.topic_tag)]?.mastery_score ?? 50;
      return ma - mb;
    });

    for (const q of unattemptedWeak) {
      if (weakItems.length >= weakTarget) break;
      pickedIds.add(q.id);
      weakItems.push({ question: q, bucket: "weak" });
    }
  }

  if (weakItems.length < weakTarget && weakTopics.length > 0) {
    const weakTopicSet = new Set(weakTopics);
    const anyWeak = shuffle(
      pool.filter((q) => isAvailable(q) && weakTopicSet.has(topicKey(q.subject, q.topic_tag))),
    );
    for (const q of anyWeak) {
      if (weakItems.length >= weakTarget) break;
      pickedIds.add(q.id);
      weakItems.push({ question: q, bucket: "weak" });
    }
  }

  // 2. New bucket (25%)
  const newItems: AdaptiveItem[] = [];
  const shuffledUnseenTopics = shuffle(unseenTopics);
  for (const tKey of shuffledUnseenTopics) {
    if (newItems.length >= newTarget) break;
    const candidates = shuffle((questionsByTopic.get(tKey) ?? []).filter((q) => isAvailable(q)));
    if (candidates.length > 0) {
      pickedIds.add(candidates[0].id);
      newItems.push({ question: candidates[0], bucket: "new" });
    }
  }

  if (newItems.length < newTarget) {
    const unattempted = shuffle(pool.filter((q) => isAvailable(q) && !progressMap[q.id]));
    for (const q of unattempted) {
      if (newItems.length >= newTarget) break;
      pickedIds.add(q.id);
      newItems.push({ question: q, bucket: "new" });
    }
  }

  // 3. Review bucket (15%)
  const reviewItems: AdaptiveItem[] = [];
  const strongTopicSet = new Set(strongTopics);
  const strongPool = shuffle(
    pool.filter(
      (q) =>
        isAvailable(q) &&
        (strongTopicSet.has(topicKey(q.subject, q.topic_tag)) ||
          progressMap[q.id]?.status === "correct"),
    ),
  );
  for (const q of strongPool) {
    if (reviewItems.length >= reviewTarget) break;
    pickedIds.add(q.id);
    reviewItems.push({ question: q, bucket: "review" });
  }

  // Fill remaining slots
  const combined: AdaptiveItem[] = [...weakItems, ...newItems, ...reviewItems];
  if (combined.length < targetCount) {
    let progressMade = true;
    while (combined.length < targetCount && progressMade) {
      progressMade = false;
      for (const tKey of shuffledUnseenTopics) {
        if (combined.length >= targetCount) break;
        const nextQ = (questionsByTopic.get(tKey) ?? []).find((q) => isAvailable(q));
        if (nextQ) {
          pickedIds.add(nextQ.id);
          combined.push({ question: nextQ, bucket: "new" });
          progressMade = true;
        }
      }
    }
  }

  if (combined.length < targetCount) {
    const rest = shuffle(pool.filter((q) => isAvailable(q)));
    for (const q of rest) {
      if (combined.length >= targetCount) break;
      pickedIds.add(q.id);
      combined.push({ question: q, bucket: "new" });
    }
  }

  if (combined.length < targetCount) {
    const fallback = shuffle(pool.filter((q) => !pickedIds.has(q.id) && q.id !== excludeLastId));
    for (const q of fallback) {
      if (combined.length >= targetCount) break;
      pickedIds.add(q.id);
      combined.push({ question: q, bucket: "review" });
    }
  }

  const wQ = shuffle(combined.filter((i) => i.bucket === "weak"));
  const nQ = shuffle(combined.filter((i) => i.bucket === "new"));
  const rQ = shuffle(combined.filter((i) => i.bucket === "review"));
  const ordered: AdaptiveItem[] = [];

  while (wQ.length > 0 || nQ.length > 0 || rQ.length > 0) {
    if (wQ.length > 0) ordered.push(wQ.shift()!);
    if (wQ.length > 0) ordered.push(wQ.shift()!);
    if (nQ.length > 0) ordered.push(nQ.shift()!);
    if (rQ.length > 0) ordered.push(rQ.shift()!);
  }

  if (ordered.length > 1 && ordered[0].question.id === excludeLastId) {
    const swapIdx = ordered.findIndex((item) => item.question.id !== excludeLastId);
    if (swapIdx > 0) {
      [ordered[0], ordered[swapIdx]] = [ordered[swapIdx], ordered[0]];
    }
  }

  return ordered;
}
