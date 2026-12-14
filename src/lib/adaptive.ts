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
    if (entry.status !== "correct" && entry.status !== "wrong") continue;
    const q = byId.get(entry.question_id);
    if (!q) continue;

    const key = topicKey(q.subject, q.topic_tag);
    const cur = stats[key] ?? {
      subject: q.subject,
      topic_tag: q.topic_tag,
      correct_count: 0,
      wrong_count: 0,
      mastery_score: 0,
      last_practiced_at: entry.updated_at,
    };

    if (entry.status === "correct") cur.correct_count += 1;
    else cur.wrong_count += 1;

    const total = cur.correct_count + cur.wrong_count;
    cur.mastery_score = total > 0 ? Math.round((cur.correct_count / total) * 1000) / 10 : 0;
    if (entry.updated_at > cur.last_practiced_at) {
      cur.last_practiced_at = entry.updated_at;
    }
    stats[key] = cur;
  }

  return stats;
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

  // Group pool by topic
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
    if (!stat || stat.correct_count + stat.wrong_count === 0) {
      unseenTopics.push(key);
    } else {
      practicedTopics.push({ key, stat });
    }
  }

  // Sort practiced topics weakest -> strongest (tie-break by more wrong answers)
  practicedTopics.sort((a, b) => {
    if (a.stat.mastery_score !== b.stat.mastery_score) {
      return a.stat.mastery_score - b.stat.mastery_score;
    }
    return b.stat.wrong_count - a.stat.wrong_count;
  });

  const weakTopics = practicedTopics
    .filter((t) => t.stat.mastery_score < 80)
    .map((t) => t.key);
  if (weakTopics.length === 0 && practicedTopics.length > 0) {
    const half = Math.max(1, Math.ceil(practicedTopics.length / 2));
    weakTopics.push(...practicedTopics.slice(0, half).map((t) => t.key));
  }

  const strongTopics = practicedTopics
    .filter((t) => t.stat.mastery_score >= 80)
    .map((t) => t.key);
  if (strongTopics.length === 0 && practicedTopics.length > 1) {
    const half = Math.floor(practicedTopics.length / 2);
    strongTopics.push(...practicedTopics.slice(half).map((t) => t.key));
  }

  const pickedIds = new Set<string>();
  const isAvailable = (q: Question) =>
    !pickedIds.has(q.id) && !recentIds.has(q.id);

  // 1. Weak bucket (60%): wrong questions first, then unattempted in weak topics, then any in weak topics
  const weakItems: AdaptiveItem[] = [];
  const wrongPool = shuffle(
    pool.filter(
      (q) =>
        isAvailable(q) &&
        progressMap[q.id]?.status === "wrong",
    ),
  ).sort((a, b) => {
    const ma = topicStatsMap[topicKey(a.subject, a.topic_tag)]?.mastery_score ?? 50;
    const mb = topicStatsMap[topicKey(b.subject, b.topic_tag)]?.mastery_score ?? 50;
    return ma - mb;
  });

  for (const q of wrongPool) {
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
      pool.filter(
        (q) =>
          isAvailable(q) && weakTopicSet.has(topicKey(q.subject, q.topic_tag)),
      ),
    );
    for (const q of anyWeak) {
      if (weakItems.length >= weakTarget) break;
      pickedIds.add(q.id);
      weakItems.push({ question: q, bucket: "weak" });
    }
  }

  // 2. New bucket (25%): sample across unseen topics first, else unattempted questions
  const newItems: AdaptiveItem[] = [];
  const shuffledUnseenTopics = shuffle(unseenTopics);
  for (const tKey of shuffledUnseenTopics) {
    if (newItems.length >= newTarget) break;
    const candidates = shuffle(
      (questionsByTopic.get(tKey) ?? []).filter((q) => isAvailable(q)),
    );
    if (candidates.length > 0) {
      pickedIds.add(candidates[0].id);
      newItems.push({ question: candidates[0], bucket: "new" });
    }
  }

  if (newItems.length < newTarget) {
    const unattempted = shuffle(
      pool.filter((q) => isAvailable(q) && !progressMap[q.id]),
    );
    for (const q of unattempted) {
      if (newItems.length >= newTarget) break;
      pickedIds.add(q.id);
      newItems.push({ question: q, bucket: "new" });
    }
  }

  // 3. Review bucket (15%): strong topics or previously correct questions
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

  // Fill remaining slots if any bucket came up short (e.g. brand-new user)
  const combined: AdaptiveItem[] = [...weakItems, ...newItems, ...reviewItems];
  if (combined.length < targetCount) {
    // Round-robin across unseen topics first for maximum diversity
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

  // If recentIds excluded everything, allow from full pool except excludeLastId
  if (combined.length < targetCount) {
    const fallback = shuffle(
      pool.filter((q) => !pickedIds.has(q.id) && q.id !== excludeLastId),
    );
    for (const q of fallback) {
      if (combined.length >= targetCount) break;
      pickedIds.add(q.id);
      combined.push({ question: q, bucket: "review" });
    }
  }

  // Interleave weak / new / review nicely and guarantee no consecutive duplicates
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

export function insertRetryInQueue(
  queue: AdaptiveItem[],
  currentIndex: number,
  question: Question,
): AdaptiveItem[] {
  // Do not duplicate if already queued soon ahead
  const ahead = queue.slice(currentIndex + 1, currentIndex + 6);
  if (ahead.some((item) => item.question.id === question.id)) {
    return queue;
  }

  const offset = 3 + Math.floor(Math.random() * 3); // 3..5 items later
  const insertAt = Math.min(queue.length, currentIndex + 1 + offset);
  // Ensure we don't place immediately after itself if queue is tiny
  const safeIndex =
    insertAt <= currentIndex + 1 && queue.length > currentIndex + 1
      ? currentIndex + 2
      : insertAt;

  const next = [...queue];
  next.splice(safeIndex, 0, { question, bucket: "retry" });
  return next;
}
