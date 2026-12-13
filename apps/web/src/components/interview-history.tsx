"use client";

import { Link } from "react-router-dom";
import { useEffect, useState } from "react";

import { getSavedInterviewSessions } from "@/lib/interview-storage";
import type { StoredInterviewSession } from "@/lib/interview-types";

export function InterviewHistory() {
  const [sessions, setSessions] = useState<StoredInterviewSession[]>([]);

  useEffect(() => {
    const refresh = () => setSessions(getSavedInterviewSessions());
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);

  if (sessions.length === 0) return null;

  return (
    <section
      aria-labelledby="report-history-title"
      className="mx-auto mt-8 max-w-5xl rounded-[24px] border border-black/[0.04] bg-white p-5 shadow-[0_8px_28px_rgba(0,0,0,0.03)] sm:p-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#0071e3]">
            Saved on this browser
          </p>
          <h2 className="mt-1 text-lg font-semibold" id="report-history-title">
            Your interview reports
          </h2>
        </div>
        <p className="text-xs text-[#8a8a8e]">
          Reports and transcripts stay on this device.
        </p>
      </div>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {sessions.map((session) => {
          const answerCount = session.transcript.filter(
            (entry) => entry.role === "you",
          ).length;
          const date = session.started_at
            ? new Date(session.started_at).toLocaleString()
            : "Date unavailable";
          return (
            <li key={session.interview_id}>
              <Link
                className="block rounded-2xl border border-black/[0.06] bg-[#fbfbfd] p-4 transition hover:border-[#0071e3]/30 hover:bg-[#f7fbff]"
                to={`/results/${session.interview_id}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">
                      {session.plan.role_title}
                    </p>
                    <p className="mt-1 text-xs text-[#6e6e73]">
                      {date} · {session.duration_minutes} min selected
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#f0f7ff] px-2.5 py-1 text-xs font-semibold text-[#0071e3]">
                    View report
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#6e6e73]">
                  {answerCount} answers ·{" "}
                  {Math.floor(session.elapsed_seconds / 60)} min practiced
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
