import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import type { StudySession } from "../types";

const GUEST_SESSIONS_KEY = "cermat_study_sessions_v1";

function loadLocalSessions(): StudySession[] {
  try {
    const raw = localStorage.getItem(GUEST_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StudySession[]) : [];
  } catch {
    return [];
  }
}

function saveLocalSessions(list: StudySession[]) {
  const capped = list.slice(0, 25);
  try {
    localStorage.setItem(GUEST_SESSIONS_KEY, JSON.stringify(capped));
  } catch {
    // Strip draft_canvases from older sessions if localStorage quota is full
    const slim = capped.map((s, idx) =>
      idx >= 3 ? { ...s, draft_canvases: {} } : s,
    );
    try {
      localStorage.setItem(GUEST_SESSIONS_KEY, JSON.stringify(slim));
    } catch {
      // ignore
    }
  }
}

export function useStudySessions(user: User | null) {
  const [sessions, setSessions] = useState<StudySession[]>(() => loadLocalSessions());
  const remoteTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!user) {
      setSessions(loadLocalSessions());
      return;
    }

    let cancelled = false;
    supabase
      .from("study_sessions")
      .select("*")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(30)
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        const remoteList: StudySession[] = data.map((row) => ({
          id: row.id,
          mode: row.mode,
          mission_id: row.mission_id,
          subject: row.subject,
          title: row.title || "",
          question_ids: Array.isArray(row.question_ids) ? row.question_ids : [],
          results: row.results || {},
          draft_canvases: row.draft_canvases || {},
          current_index: row.current_index ?? 0,
          status: row.status,
          score: row.score ?? 0,
          started_at: row.started_at,
          updated_at: row.updated_at,
        }));

        // Merge with any newer local sessions (e.g. from immediate beforeunload save)
        const local = loadLocalSessions();
        const mergedMap = new Map<string, StudySession>();
        for (const s of remoteList) mergedMap.set(s.id, s);
        for (const l of local) {
          const r = mergedMap.get(l.id);
          if (!r || l.updated_at > r.updated_at) {
            mergedMap.set(l.id, l);
          }
        }
        const merged = [...mergedMap.values()].sort((a, b) =>
          b.updated_at.localeCompare(a.updated_at),
        );
        setSessions(merged);
        saveLocalSessions(merged);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  const syncRemoteNow = useCallback(
    async (session: StudySession) => {
      if (!user) return;
      await supabase.from("study_sessions").upsert(
        {
          id: session.id,
          user_id: user.id,
          mode: session.mode,
          mission_id: session.mission_id,
          subject: session.subject,
          title: session.title,
          question_ids: session.question_ids,
          results: session.results,
          draft_canvases: session.draft_canvases,
          current_index: session.current_index,
          status: session.status,
          score: session.score,
          started_at: session.started_at,
          updated_at: session.updated_at,
        },
        { onConflict: "id" },
      );
    },
    [user],
  );

  const upsertSession = useCallback(
    (session: StudySession, options?: { debounceRemoteMs?: number }) => {
      setSessions((prev) => {
        const filtered = prev.filter((s) => s.id !== session.id);
        const next = [session, ...filtered];
        saveLocalSessions(next);
        return next;
      });

      if (user) {
        const delay = options?.debounceRemoteMs ?? 0;
        if (remoteTimersRef.current[session.id]) {
          window.clearTimeout(remoteTimersRef.current[session.id]);
          delete remoteTimersRef.current[session.id];
        }
        if (delay > 0) {
          remoteTimersRef.current[session.id] = window.setTimeout(() => {
            delete remoteTimersRef.current[session.id];
            syncRemoteNow(session);
          }, delay);
        } else {
          syncRemoteNow(session);
        }
      }
    },
    [user, syncRemoteNow],
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== sessionId);
        saveLocalSessions(next);
        return next;
      });
      if (user) {
        await supabase
          .from("study_sessions")
          .delete()
          .eq("user_id", user.id)
          .eq("id", sessionId);
      }
    },
    [user],
  );

  const inProgressSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.status === "in_progress" && s.question_ids.length > 0)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [sessions],
  );

  const latestInProgressSession = inProgressSessions[0] ?? null;

  return {
    sessions,
    inProgressSessions,
    latestInProgressSession,
    upsertSession,
    deleteSession,
  };
}
