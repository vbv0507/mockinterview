import type { StoredInterviewSession } from "@/lib/interview-types";

export const SESSION_LOADING_SNAPSHOT = "__interview_session_loading__";
export const SESSION_MISSING_SNAPSHOT = "__interview_session_missing__";

export function subscribeToSessionStorage(callback: () => void) {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

export function getServerSessionSnapshot(): string | null {
  return SESSION_LOADING_SNAPSHOT;
}

export function getBrowserSessionSnapshot(storageKey: string): string {
  return (
    window.localStorage.getItem(storageKey) ??
    window.sessionStorage.getItem(storageKey) ??
    SESSION_MISSING_SNAPSHOT
  );
}

export function getSavedInterviewSessions(): StoredInterviewSession[] {
  const sessionsById = new Map<string, StoredInterviewSession>();
  const storages = [window.sessionStorage, window.localStorage];
  for (const storage of storages) {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith("interview-coach:")) continue;
      const saved = storage.getItem(key);
      if (!saved) continue;

      try {
        const session = JSON.parse(saved) as StoredInterviewSession;
        if (
          session.interview_id &&
          session.plan?.role_title &&
          session.report &&
          key === `interview-coach:${session.interview_id}`
        ) {
          sessionsById.set(session.interview_id, {
            ...session,
            company_name:
              typeof session.company_name === "string"
                ? session.company_name
                : null,
            company_research: session.company_research ?? null,
            duration_minutes: session.duration_minutes ?? 10,
            started_at: session.started_at ?? null,
            elapsed_seconds: session.elapsed_seconds ?? 0,
            transcript: Array.isArray(session.transcript)
              ? session.transcript
              : [],
          });
        }
      } catch {
        continue;
      }
    }
  }
  return Array.from(sessionsById.values()).sort((left, right) => {
    const leftDate = left.started_at ? Date.parse(left.started_at) : 0;
    const rightDate = right.started_at ? Date.parse(right.started_at) : 0;
    return rightDate - leftDate;
  });
}

export function readInterviewSession(
  savedSession: string | null,
  interviewId: string,
): { session: StoredInterviewSession | null; error: string } {
  if (savedSession === SESSION_LOADING_SNAPSHOT) {
    return { session: null, error: "" };
  }
  if (savedSession === SESSION_MISSING_SNAPSHOT) {
    return {
      session: null,
      error:
        "This interview session is unavailable in this browser. Return to setup and create it again.",
    };
  }
  if (!savedSession) {
    return {
      session: null,
      error:
        "This interview session is unavailable in this browser. Return to setup and create it again.",
    };
  }

  try {
    const parsed = JSON.parse(savedSession) as StoredInterviewSession;
    if (
      parsed.interview_id !== interviewId ||
      !parsed.plan ||
      !Array.isArray(parsed.plan.questions)
    ) {
      return { session: null, error: "The saved interview session is invalid." };
    }

    return {
      session: {
        ...parsed,
        company_name:
          typeof parsed.company_name === "string" ? parsed.company_name : null,
        company_research: parsed.company_research ?? null,
        duration_minutes:
          parsed.duration_minutes === 2 ||
          parsed.duration_minutes === 10 ||
          parsed.duration_minutes === 30 ||
          parsed.duration_minutes === 60
            ? parsed.duration_minutes
            : 10,
        started_at: parsed.started_at ?? null,
        elapsed_seconds: parsed.elapsed_seconds ?? 0,
        transcript: Array.isArray(parsed.transcript) ? parsed.transcript : [],
      },
      error: "",
    };
  } catch {
    return { session: null, error: "The saved interview session is invalid." };
  }
}
