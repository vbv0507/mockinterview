"use client";

import { Link } from "react-router-dom";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import {
  getBrowserSessionSnapshot,
  getServerSessionSnapshot,
  readInterviewSession,
  subscribeToSessionStorage,
} from "@/lib/interview-storage";
import { getInterviewStorageKey } from "@/lib/interview-types";

const READINESS_LABELS = {
  ready: "Ready for more mock interviews",
  practice_more: "Keep practicing",
  not_ready: "Not ready yet",
  insufficient_evidence: "Not enough evidence",
} as const;

const READINESS_STYLES = {
  ready: "bg-[#e6f4ea] text-[#26733b]",
  practice_more: "bg-[#fff4dd] text-[#855b00]",
  not_ready: "bg-[#fff0ee] text-[#b42318]",
  insufficient_evidence: "bg-[#f0f0f2] text-[#55555a]",
} as const;

export function ResultsReport({ interviewId }: { interviewId: string }) {
  const storageKey = getInterviewStorageKey(interviewId);
  const getSessionSnapshot = useCallback(
    () => getBrowserSessionSnapshot(storageKey),
    [storageKey],
  );
  const savedSession = useSyncExternalStore(
    subscribeToSessionStorage,
    getSessionSnapshot,
    getServerSessionSnapshot,
  );
  const sessionState = useMemo(
    () => readInterviewSession(savedSession, interviewId),
    [savedSession, interviewId],
  );
  const session = sessionState.session;

  if (sessionState.error) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-semibold">Report unavailable</h1>
        <p className="mt-3 text-sm leading-6 text-[#6e6e73]">
          {sessionState.error}
        </p>
        <Link
          className="mt-6 rounded-full bg-[#0071e3] px-5 py-3 text-sm font-semibold text-white"
          to="/"
        >
          Return to setup
        </Link>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center text-sm text-[#6e6e73]">
        Loading your feedback…
      </main>
    );
  }

  if (!session.report) {
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-semibold">No report has been created</h1>
        <p className="mt-3 text-sm leading-6 text-[#6e6e73]">
          Finish the interview and generate feedback before opening this page.
        </p>
        <Link
          className="mt-6 rounded-full bg-[#0071e3] px-5 py-3 text-sm font-semibold text-white"
          to={`/interview/${interviewId}`}
        >
          Return to interview
        </Link>
      </main>
    );
  }

  const report = session.report;
  const dimensions = [
    { title: "Knowledge", dimension: report.knowledge },
    { title: "Answer quality", dimension: report.answer_quality },
    { title: "Communication", dimension: report.communication },
    { title: "Answer confidence", dimension: report.confidence },
  ];
  const scoredDimensions = dimensions.filter(
    ({ dimension }) => dimension.score > 0,
  );
  const overallScore =
    scoredDimensions.length > 0
      ? Math.round(
          scoredDimensions.reduce(
            (total, { dimension }) => total + dimension.score,
            0,
          ) / scoredDimensions.length,
        )
      : null;
  const candidateAnswers = session.transcript.filter(
    (entry) => entry.role === "you",
  ).length;

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-5 pb-12 pt-5 sm:px-8 sm:pt-8">
      <header className="flex items-center justify-between">
        <Link className="flex items-center gap-2.5" to="/">
          <span className="flex size-9 items-center justify-center rounded-xl bg-[#1d1d1f] text-sm font-semibold text-white">
            i
          </span>
          <span className="text-sm font-semibold tracking-tight">
            Interview Coach
          </span>
        </Link>
        <span className="rounded-full border border-black/5 bg-white/70 px-3 py-1.5 text-xs font-medium text-[#6e6e73]">
          Mock interview report
        </span>
      </header>

      <section className="mx-auto mt-12 max-w-3xl text-center sm:mt-16">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#0071e3]">
          The honest debrief
        </p>
        <h1 className="mt-3 text-4xl font-semibold tracking-[-0.045em] sm:text-6xl">
          Here’s what to work on.
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-[#6e6e73] sm:text-base">
          {session.plan.role_title} · {session.duration_minutes} min selected ·{" "}
          {Math.ceil(session.elapsed_seconds / 60)} min practiced ·{" "}
          {candidateAnswers} candidate answers
        </p>
      </section>

      <div className="mx-auto mt-9 max-w-5xl space-y-5">
        <section className="grid gap-5 md:grid-cols-[0.75fr_1.25fr]">
          <div className="rounded-[28px] bg-[#1d1d1f] p-6 text-white sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/55">
              Mock readiness
            </p>
            <div className="mt-4 flex items-end gap-2">
              <span className="text-6xl font-semibold tracking-[-0.06em]">
                {overallScore ?? "—"}
              </span>
              <span className="pb-2 text-sm text-white/55">
                {overallScore === null ? "not scored" : "/ 10 average"}
              </span>
            </div>
            <span
              className={`mt-4 inline-flex rounded-full px-3 py-1.5 text-xs font-semibold ${READINESS_STYLES[report.readiness]}`}
            >
              {READINESS_LABELS[report.readiness]}
            </span>
            <p className="mt-4 text-sm leading-6 text-white/70">
              {report.readiness_reason}
            </p>
          </div>

          <div className="rounded-[28px] border border-black/[0.04] bg-white p-6 shadow-[0_12px_40px_rgba(0,0,0,0.035)] sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#0071e3]">
              Summary
            </p>
            <p className="mt-3 text-base leading-7 text-[#343438]">
              {report.overall_summary}
            </p>
            <div className="mt-5 rounded-2xl bg-[#f5f5f7] p-4">
              <p className="text-xs font-semibold text-[#1d1d1f]">
                Confidence score limitation
              </p>
              <p className="mt-1 text-xs leading-5 text-[#6e6e73]">
                This is based on answer wording in the transcript only. The app
                does not score vocal tone, volume, pace, pauses, or personality.
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="scores-title">
          <h2 className="mb-3 text-lg font-semibold" id="scores-title">
            Performance by area
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {dimensions.map(({ title, dimension }) => (
              <section
                className="rounded-[24px] border border-black/[0.04] bg-white p-5"
                key={title}
              >
                <div className="flex items-start justify-between gap-4">
                  <h3 className="text-sm font-semibold">{title}</h3>
                  <span className="text-sm font-semibold text-[#1d1d1f]">
                    {dimension.score === 0 ? "Not scored" : `${dimension.score}/10`}
                  </span>
                </div>
                <div
                  aria-label={
                    dimension.score === 0
                      ? `${title}: not scored`
                      : `${title}: ${dimension.score} out of 10`
                  }
                  className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#f0f0f2]"
                  role="img"
                >
                  <div
                    className="h-full rounded-full bg-[#0071e3]"
                    style={{ width: `${dimension.score * 10}%` }}
                  />
                </div>
                <p className="mt-3 text-sm leading-6 text-[#55555a]">
                  {dimension.summary}
                </p>
                {dimension.evidence.length > 0 && (
                  <ul className="mt-4 space-y-3">
                    {dimension.evidence.map((item, index) => (
                      <li
                        className="rounded-xl bg-[#f7f7f9] p-3"
                        key={`${item.answer_number}-${index}`}
                      >
                        <p className="text-[11px] font-semibold text-[#6e6e73]">
                          Answer {item.answer_number}
                        </p>
                        <blockquote className="mt-1 border-l-2 border-[#0071e3]/40 pl-3 text-xs italic leading-5 text-[#343438]">
                          “{item.quote}”
                        </blockquote>
                        <p className="mt-2 text-xs leading-5 text-[#6e6e73]">
                          {item.observation}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </section>

        <section className="grid gap-5 md:grid-cols-2">
          <ReportList title="What worked" items={report.strengths} tone="green" />
          <ReportList
            title="Weak areas to address"
            items={report.weak_areas}
            tone="amber"
          />
        </section>

        <section className="rounded-[28px] border border-black/[0.04] bg-white p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#0071e3]">
            Your next practice steps
          </p>
          <ol className="mt-4 space-y-3">
            {report.practice_actions.map((action, index) => (
              <li className="flex gap-3 text-sm leading-6" key={`${index}-${action}`}>
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#f0f7ff] text-xs font-semibold text-[#0071e3]">
                  {index + 1}
                </span>
                <span>{action}</span>
              </li>
            ))}
          </ol>
        </section>

        <details className="rounded-[24px] border border-black/[0.04] bg-white p-5">
          <summary className="cursor-pointer text-sm font-semibold">
            Review transcript
          </summary>
          <ol className="mt-4 space-y-3">
            {session.transcript.map((entry, index) => (
              <li
                className="rounded-xl bg-[#f7f7f9] p-4"
                key={`${entry.created_at}-${index}`}
              >
                <p className="text-xs font-semibold text-[#6e6e73]">
                  {entry.role === "you" ? "You" : "Interviewer"}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-6">
                  {entry.text}
                </p>
              </li>
            ))}
          </ol>
        </details>

        <p className="px-3 text-center text-xs leading-5 text-[#8a8a8e]">
          This is a practice assessment—not a prediction of a real employer’s
          hiring decision. Scores are based only on the saved transcript.
        </p>

        <div className="flex justify-center">
          <Link
            className="rounded-full bg-[#0071e3] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#0077ed]"
            to="/"
          >
            Start another practice
          </Link>
        </div>
      </div>
    </main>
  );
}

function ReportList({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[];
  tone: "green" | "amber";
}) {
  return (
    <section className="rounded-[24px] border border-black/[0.04] bg-white p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {items.length > 0 ? (
        <ul className="mt-3 space-y-2.5">
          {items.map((item, index) => (
            <li
              className={`rounded-xl px-3.5 py-3 text-sm leading-5 ${
                tone === "green"
                  ? "bg-[#f3faf5] text-[#315d3b]"
                  : "bg-[#fff9ed] text-[#72571f]"
              }`}
              key={`${index}-${item}`}
            >
              {item}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-[#6e6e73]">
          No specific items were identified from this transcript.
        </p>
      )}
    </section>
  );
}
