"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  getInterviewStorageKey,
  type InterviewPlanResponse,
  type StoredInterviewSession,
} from "@/lib/interview-types";
import { API_BASE_URL } from "@/lib/api";
import { formatCompanyResearchSummary } from "@/lib/company-research-format";
import { InterviewHistory } from "@/components/interview-history";
import { getGeminiApiKey, saveGeminiApiKey } from "@/lib/gemini-api-key";
import {
  getLocationRateLimitHeaders,
  hasLocationRateLimitConsent,
  LOCATION_RATE_LIMIT_NOTICE,
  saveLocationRateLimitConsent,
} from "@/lib/rate-limit-location";

type ResumeParseResult = {
  file_name: string;
  resume_text: string;
  character_count: number;
  page_count: number | null;
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function ResumeWorkspace() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [includeCompanyResearch, setIncludeCompanyResearch] = useState(false);
  const [parsedResume, setParsedResume] = useState<ResumeParseResult | null>(
    null,
  );
  const [error, setError] = useState("");
  const [planError, setPlanError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isPlanning, setIsPlanning] = useState(false);
  const [hasGeminiConsent, setHasGeminiConsent] = useState(false);
  const [hasLocationConsent, setHasLocationConsent] = useState(
    hasLocationRateLimitConsent,
  );
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [userApiKeyRequired, setUserApiKeyRequired] = useState(true);
  const [interviewPlan, setInterviewPlan] =
    useState<InterviewPlanResponse | null>(null);

  useEffect(() => {
    async function loadApiSettings() {
      try {
        const response = await fetch(`${API_BASE_URL}/api/v1/config`);
        if (!response.ok) throw new Error("Could not load API configuration.");
        const config = (await response.json()) as {
          user_api_key_required?: boolean;
        };
        setUserApiKeyRequired(config.user_api_key_required !== false);
      } catch {
        setUserApiKeyRequired(true);
      }
      setGeminiApiKey(getGeminiApiKey());
    }

    void loadApiSettings();
  }, []);

  function chooseFile(nextFile?: File) {
    setError("");
    setParsedResume(null);
    setInterviewPlan(null);
    setHasGeminiConsent(false);
    if (!nextFile) return;

    const extension = nextFile.name.split(".").pop()?.toLowerCase();
    if (extension !== "pdf" && extension !== "docx") {
      setFile(null);
      setError("Choose a PDF or DOCX file.");
      return;
    }

    if (nextFile.size > MAX_FILE_BYTES) {
      setFile(null);
      setError("Your resume must be 10 MB or smaller.");
      return;
    }

    setFile(nextFile);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) {
      setError("Add your resume to continue.");
      return;
    }
    setError("");
    setIsParsing(true);
    setInterviewPlan(null);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/resumes/parse`, {
        method: "POST",
        body: formData,
      });
      const body = (await response.json()) as
        | ResumeParseResult
        | { detail?: string };

      if (!response.ok) {
        const detail = "detail" in body ? body.detail : undefined;
        throw new Error(detail || "We couldn't read that resume.");
      }

      if (!("resume_text" in body)) {
        throw new Error("The resume parser returned an unexpected response.");
      }
      setParsedResume(body);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Couldn't connect to the resume parser. Check that the API is running.",
      );
    } finally {
      setIsParsing(false);
    }
  }

  async function createInterviewPlan() {
    if (!parsedResume || !hasGeminiConsent) return;
    if (!hasLocationConsent) {
      setPlanError("Agree to the location notice to create an interview plan.");
      return;
    }
    if (userApiKeyRequired && !geminiApiKey.trim()) {
      setPlanError("Enter your Gemini API key to create an interview plan.");
      return;
    }

    setPlanError("");
    setIsPlanning(true);
    try {
      const locationHeaders = await getLocationRateLimitHeaders();
      const response = await fetch(`${API_BASE_URL}/api/v1/interviews/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...locationHeaders },
        body: JSON.stringify({
          resume_text: parsedResume.resume_text,
          company_name: companyName.trim() || null,
          job_description: jobDescription.trim() || null,
          include_company_research: includeCompanyResearch,
          duration_minutes: durationMinutes,
          api_key: geminiApiKey.trim() || null,
        }),
      });
      const body = (await response.json()) as
        | InterviewPlanResponse
        | { detail?: string };

      if (!response.ok) {
        const detail = "detail" in body ? body.detail : undefined;
        throw new Error(detail || "We couldn't create your interview plan.");
      }

      if (!("plan" in body) || !("interview_id" in body)) {
        throw new Error("The interview planner returned an unexpected response.");
      }
      saveGeminiApiKey(geminiApiKey);
      setInterviewPlan(body);
    } catch (requestError) {
      setPlanError(
        requestError instanceof Error
          ? requestError.message
          : "Couldn't connect to the interview planner. Check that the API is running.",
      );
    } finally {
      setIsPlanning(false);
    }
  }

  function startVoiceInterview() {
    if (!interviewPlan) return;

    const session: StoredInterviewSession = {
      interview_id: interviewPlan.interview_id,
      plan: interviewPlan.plan,
      company_name: interviewPlan.company_name,
      company_research: interviewPlan.company_research,
      job_description: jobDescription.trim() || null,
      duration_minutes: durationMinutes,
      started_at: null,
      elapsed_seconds: 0,
      transcript: [],
    };

    try {
      localStorage.setItem(
        getInterviewStorageKey(session.interview_id),
        JSON.stringify(session),
      );
      navigate(`/interview/${session.interview_id}`);
    } catch {
      setPlanError(
        "Your browser couldn't prepare the interview session. Check available storage and try again.",
      );
    }
  }

  function handleDrop(event: React.DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(false);
    chooseFile(event.dataTransfer.files[0]);
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-5 pb-10 pt-5 sm:px-8 sm:pt-8">
      <header className="flex items-center justify-between">
        <Link
          aria-label="Interview Coach home"
          className="flex items-center gap-2.5"
          to="/"
        >
          <span className="flex size-9 items-center justify-center rounded-xl bg-[#1d1d1f] text-sm font-semibold text-white">
            i
          </span>
          <span className="text-sm font-semibold tracking-tight">
            Interview Coach
          </span>
        </Link>
        <span className="rounded-full border border-black/5 bg-white/70 px-3 py-1.5 text-xs font-medium text-[#6e6e73]">
          Personal practice
        </span>
      </header>

      <section className="mx-auto mt-14 max-w-3xl text-center sm:mt-20">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#0071e3]">
          A calmer way to prepare
        </p>
        <h1 className="mt-4 text-4xl font-semibold tracking-[-0.045em] text-[#1d1d1f] sm:text-6xl">
          Walk in ready.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-7 text-[#6e6e73] sm:text-lg">
          Start with your resume. Add a job description if you have one. We’ll
          use them to shape a practice interview around you.
        </p>
      </section>

      <InterviewHistory />

      <nav
        aria-label="Interview preparation steps"
        className="mx-auto mt-9 flex max-w-lg items-center justify-center gap-3 text-xs font-medium sm:gap-5"
      >
        <span className="flex items-center gap-2 text-[#1d1d1f]">
          <span className="flex size-6 items-center justify-center rounded-full bg-[#1d1d1f] text-[11px] text-white">
            1
          </span>
          Your details
        </span>
        <span aria-hidden="true" className="h-px w-8 bg-black/10 sm:w-16" />
        <span className="flex items-center gap-2 text-[#9a9a9e]">
          <span className="flex size-6 items-center justify-center rounded-full border border-black/10 text-[11px]">
            2
          </span>
          Interview
        </span>
        <span aria-hidden="true" className="h-px w-8 bg-black/10 sm:w-16" />
        <span className="flex items-center gap-2 text-[#9a9a9e]">
          <span className="flex size-6 items-center justify-center rounded-full border border-black/10 text-[11px]">
            3
          </span>
          Feedback
        </span>
      </nav>

      <div className="mx-auto mt-9 grid max-w-5xl gap-5 lg:grid-cols-[1.55fr_0.85fr]">
        <section className="rounded-[28px] border border-black/[0.04] bg-white p-5 shadow-[0_12px_40px_rgba(0,0,0,0.045)] sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">
                Your interview, your background
              </h2>
              <p className="mt-1.5 text-sm leading-6 text-[#6e6e73]">
                Upload a resume and we’ll prepare it for your practice session.
              </p>
            </div>
            <span className="hidden rounded-full bg-[#f5f5f7] px-3 py-1.5 text-xs text-[#6e6e73] sm:inline-flex">
              Step 1 of 3
            </span>
          </div>

          <form className="mt-7 space-y-6" onSubmit={handleSubmit}>
            <div>
              <label className="mb-2 block text-sm font-medium" htmlFor="resume">
                Resume <span className="text-[#d93025]">*</span>
              </label>
              <input
                ref={fileInputRef}
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                id="resume"
                onChange={(event) => {
                  chooseFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
                type="file"
              />
              <label
                className={`flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-5 py-6 text-center transition-colors ${
                  isDragging
                    ? "border-[#0071e3] bg-[#f0f7ff]"
                    : "border-[#d2d2d7] bg-[#fbfbfd] hover:border-[#0071e3] hover:bg-[#f7fbff]"
                }`}
                htmlFor="resume"
                onDragEnter={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleDrop}
              >
                <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-white text-[#0071e3] shadow-sm">
                  <UploadIcon />
                </span>
                <span className="text-sm font-medium text-[#1d1d1f]">
                  {file ? file.name : "Choose a file or drag it here"}
                </span>
                <span className="mt-1 text-xs text-[#6e6e73]">
                  PDF or DOCX · up to 10 MB
                </span>
              </label>
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium" htmlFor="company-name">
                Company name <span className="font-normal text-[#8a8a8e]">Optional</span>
              </label>
              <input
                className="block h-11 w-full rounded-xl border border-[#d2d2d7] bg-white px-3 text-sm outline-none transition focus:border-[#0071e3] focus:ring-4 focus:ring-[#0071e3]/10"
                id="company-name"
                maxLength={120}
                onChange={(event) => {
                  setCompanyName(event.target.value);
                  setIncludeCompanyResearch(false);
                  setInterviewPlan(null);
                }}
                placeholder="e.g. Acme"
                value={companyName}
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <label
                  className="text-sm font-medium"
                  htmlFor="job-description"
                >
                  Job description
                </label>
                <span className="text-xs text-[#8a8a8e]">Optional</span>
              </div>
              <textarea
                className="min-h-28 w-full resize-y rounded-2xl border border-[#d2d2d7] bg-white px-4 py-3 text-sm leading-6 outline-none transition focus:border-[#0071e3] focus:ring-4 focus:ring-[#0071e3]/10"
                id="job-description"
                onChange={(event) => {
                  setJobDescription(event.target.value);
                  setIncludeCompanyResearch(false);
                  setInterviewPlan(null);
                  setHasGeminiConsent(false);
                }}
                maxLength={20_000}
                placeholder="Paste the role description to make your practice more relevant."
                value={jobDescription}
              />
            </div>

            {companyName.trim() && jobDescription.trim() && (
              <label className="flex cursor-pointer gap-3 rounded-xl bg-[#f5f5f7] p-4 text-xs leading-5 text-[#55555a]">
                <input
                  checked={includeCompanyResearch}
                  className="mt-1 size-4 shrink-0 accent-[#0071e3]"
                  onChange={(event) => {
                    setIncludeCompanyResearch(event.target.checked);
                    setInterviewPlan(null);
                  }}
                  type="checkbox"
                />
                <span>
                  Search public candidate interview experiences on LeetCode,
                  Reddit, and GeeksforGeeks to tailor this practice. This sends
                  the company name and a short job-description excerpt to
                  Exa Search, then sends the company, full job description,
                  and result excerpts to Gemini. Your resume is not sent to
                  Exa Search. Company research requires an Exa API key
                  configured on the API server; provider quota or charges
                  may apply. Results are anecdotal, may be outdated, and
                  include links to the sources.
                </span>
              </label>
            )}

            <div>
              <label className="mb-2 block text-sm font-medium" htmlFor="gemini-api-key">
                Gemini API key{" "}
                {userApiKeyRequired ? (
                  <span className="text-[#d93025]">*</span>
                ) : (
                  <span className="font-normal text-[#8a8a8e]">
                    (optional on this server)
                  </span>
                )}
              </label>
              <input
                autoComplete="off"
                className="block h-11 w-full rounded-xl border border-[#d2d2d7] bg-white px-3 text-sm outline-none transition focus:border-[#0071e3] focus:ring-4 focus:ring-[#0071e3]/10"
                id="gemini-api-key"
                maxLength={512}
                onChange={(event) => {
                  setGeminiApiKey(event.target.value);
                  setInterviewPlan(null);
                  try {
                    saveGeminiApiKey(event.target.value);
                  } catch {
                    setPlanError(
                      "This browser could not temporarily store the API key. Enable site storage and try again.",
                    );
                  }
                }}
                placeholder={
                  userApiKeyRequired
                    ? "Required to use Gemini"
                    : "Use the API server's key, or enter your own"
                }
                type="password"
                value={geminiApiKey}
              />
              <p className="mt-1.5 text-xs leading-5 text-[#6e6e73]">
                Sent to the API server for Gemini requests. Kept only in this
                browser tab; it is not saved with your report.
              </p>
            </div>

            {error && (
              <p
                aria-live="polite"
                className="rounded-xl bg-[#fff2f0] px-4 py-3 text-sm text-[#b42318]"
                role="alert"
              >
                {error}
              </p>
            )}

            <button
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0071e3] px-5 text-sm font-semibold text-white transition hover:bg-[#0077ed] disabled:cursor-not-allowed disabled:bg-[#a8c9ef]"
              disabled={!file || isParsing}
              type="submit"
            >
              {isParsing ? (
                <>
                  <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  Reading your resume…
                </>
              ) : (
                "Prepare my resume"
              )}
            </button>
          </form>

          {parsedResume && (
            <section
              aria-labelledby="parsed-resume-title"
              className="mt-6 rounded-2xl border border-[#d6eadc] bg-[#f6fbf7] p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3
                    className="text-sm font-semibold text-[#1d1d1f]"
                    id="parsed-resume-title"
                  >
                    Resume text extracted
                  </h3>
                  <p className="mt-1 text-xs text-[#6e6e73]">
                    {parsedResume.file_name} ·{" "}
                    {parsedResume.character_count.toLocaleString()} characters
                    {parsedResume.page_count !== null &&
                      ` · ${parsedResume.page_count} pages`}
                  </p>
                </div>
                <span className="rounded-full bg-[#e6f4ea] px-2.5 py-1 text-xs font-medium text-[#26733b]">
                  Ready
                </span>
              </div>
              <pre className="mt-4 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-white p-4 font-sans text-xs leading-5 text-[#4b4b50]">
                {parsedResume.resume_text}
              </pre>
              <p className="mt-3 text-xs leading-5 text-[#6e6e73]">
                Your resume was parsed locally by the API and was not saved.
                Creating an interview plan below will send its text and any
                job description to Gemini.
              </p>
            </section>
          )}

          {parsedResume && (
            <section
              aria-labelledby="plan-title"
              className="mt-6 border-t border-black/[0.06] pt-6"
            >
              <h3 className="text-lg font-semibold tracking-tight" id="plan-title">
                Set up your interview
              </h3>
              <p className="mt-1 text-sm leading-6 text-[#6e6e73]">
                Choose how long to practice. Your interview will explore your
                experience, projects, and the technologies in your resume.
              </p>

              <div className="mt-5">
                <label className="text-sm font-medium" htmlFor="interview-duration">
                  Interview duration
                  <select
                    className="mt-2 block h-11 w-full rounded-xl border border-[#d2d2d7] bg-white px-3 text-sm outline-none focus:border-[#0071e3] focus:ring-4 focus:ring-[#0071e3]/10"
                    id="interview-duration"
                    onChange={(event) => {
                      setDurationMinutes(Number(event.target.value));
                      setInterviewPlan(null);
                    }}
                    value={durationMinutes}
                  >
                    <option value={2}>2 minutes · platform test</option>
                    <option value={10}>10 minutes · quick practice</option>
                    <option value={30}>30 minutes · full practice</option>
                    <option value={60}>60 minutes · deep practice</option>
                  </select>
                </label>
              </div>

              <label className="mt-5 flex cursor-pointer gap-3 rounded-xl bg-[#f5f5f7] p-4 text-xs leading-5 text-[#55555a]">
                <input
                  checked={hasLocationConsent}
                  className="mt-1 size-4 shrink-0 accent-[#0071e3]"
                  onChange={(event) => {
                    const consented = event.target.checked;
                    try {
                      saveLocationRateLimitConsent(consented);
                      setHasLocationConsent(consented);
                      setPlanError("");
                    } catch (consentError) {
                      setPlanError(
                        consentError instanceof Error
                          ? consentError.message
                          : "Could not save your location permission.",
                      );
                    }
                  }}
                  type="checkbox"
                />
                <span>
                  I agree to provide location for rate limiting.{" "}
                  {LOCATION_RATE_LIMIT_NOTICE}
                </span>
              </label>

              <label className="mt-5 flex cursor-pointer gap-3 rounded-xl bg-[#f5f5f7] p-4 text-xs leading-5 text-[#55555a]">
                <input
                  checked={hasGeminiConsent}
                  className="mt-1 size-4 shrink-0 accent-[#0071e3]"
                  onChange={(event) =>
                    setHasGeminiConsent(event.target.checked)
                  }
                  type="checkbox"
                />
                <span>
                  I understand my resume, optional job description, and
                  company name (if provided) will be sent to Google Gemini to
                  create this plan. If company research is enabled, the company
                  name and a short job-description excerpt are sent to Exa
                  Search, and returned excerpts are sent to Gemini. Google may
                  use
                  free-tier content to improve its products; I’ve removed any
                  sensitive details I don’t want to share. My plan, transcript,
                  and report will be saved in this browser until I clear them.
                </span>
              </label>

              {planError && (
                <p
                  aria-live="polite"
                  className="mt-4 rounded-xl bg-[#fff2f0] px-4 py-3 text-sm text-[#b42318]"
                  role="alert"
                >
                  {planError}
                </p>
              )}

              <button
                className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[#1d1d1f] px-5 text-sm font-semibold text-white transition hover:bg-black disabled:cursor-not-allowed disabled:bg-[#a8a8ad]"
                disabled={!hasGeminiConsent || !hasLocationConsent || isPlanning}
                onClick={createInterviewPlan}
                type="button"
              >
                {isPlanning ? "Preparing your questions…" : "Create interview plan"}
              </button>

              {interviewPlan && (
                <div className="mt-6 rounded-2xl border border-black/[0.06] bg-[#fbfbfd] p-4 sm:p-5">
                  {interviewPlan.company_research && (
                    <section className="mb-5 rounded-xl border border-[#d9e8fb] bg-[#f4f9ff] p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[#0071e3]">
                        Public interview experiences · anecdotal
                      </p>
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#4b4b50]">
                        {formatCompanyResearchSummary(
                          interviewPlan.company_research.summary,
                        )}
                      </p>
                      {interviewPlan.company_research.sources.length > 0 && (
                        <ul className="mt-3 space-y-1.5">
                          {interviewPlan.company_research.sources.map((source, index) => (
                            <li key={source.url}>
                              <a
                                className="text-xs font-medium text-[#0066cc] underline underline-offset-2"
                                href={source.url}
                                rel="noreferrer"
                                target="_blank"
                              >
                                [{index + 1}] {source.title} · {source.domain}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-[#0071e3]">
                      Your practice plan
                    </p>
                    <h4 className="mt-1 text-base font-semibold">
                      {interviewPlan.plan.role_title}
                    </h4>
                    <p className="mt-1 text-sm leading-6 text-[#6e6e73]">
                      {interviewPlan.plan.role_summary}
                    </p>
                    <p className="mt-2 text-xs leading-5 text-[#6e6e73]">
                      {durationMinutes} minutes · planned questions are starting
                      points; the interviewer may ask follow-ups and relevant
                      technology questions.
                    </p>
                  </div>
                  <ol className="mt-4 space-y-3">
                    {interviewPlan.plan.questions.map((question, index) => (
                      <li
                        className="rounded-xl bg-white p-3.5"
                        key={`${index}-${question.question}`}
                      >
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-[#f0f7ff] text-xs font-semibold text-[#0071e3]">
                            {index + 1}
                          </span>
                          <div>
                            <p className="text-sm font-medium">
                              {question.question}
                            </p>
                            <p className="mt-1 text-xs text-[#6e6e73]">
                              {question.focus}
                            </p>
                            {question.resume_evidence && (
                              <p className="mt-1 text-xs text-[#6e6e73]">
                                Resume/JD basis: {question.resume_evidence}
                              </p>
                            )}
                            {(question.company_research_source_indices ?? []).map(
                              (sourceIndex) => {
                                const source =
                                  interviewPlan.company_research?.sources[
                                    sourceIndex - 1
                                  ];
                                if (!source) return null;

                                return (
                                  <a
                                    className="mt-1 block text-xs font-medium text-[#0066cc] underline underline-offset-2"
                                    href={source.url}
                                    key={source.url}
                                    rel="noreferrer"
                                    target="_blank"
                                  >
                                    Public interview report [{sourceIndex}]:{" "}
                                    {source.title}
                                  </a>
                                );
                              },
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ol>
                  <button
                    className="mt-5 flex min-h-12 w-full items-center justify-center rounded-full bg-[#0071e3] px-5 text-sm font-semibold text-white transition hover:bg-[#0077ed]"
                    onClick={startVoiceInterview}
                    type="button"
                  >
                    Start voice interview
                  </button>
                </div>
              )}
            </section>
          )}
        </section>

        <aside className="flex flex-col gap-5">
          <section className="rounded-[28px] bg-[#1d1d1f] p-6 text-white sm:p-7">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/55">
              Built for practice
            </p>
            <h2 className="mt-4 text-2xl font-semibold leading-tight tracking-tight">
              Better preparation starts with a real conversation.
            </h2>
            <div className="mt-7 space-y-5">
              <FeatureRow
                number="01"
                title="Grounded in your experience"
                description="Use your resume to focus on the work you’ve actually done."
              />
              <FeatureRow
                number="02"
                title="Tailored to the role"
                description="Add a job description when you want role-specific practice."
              />
              <FeatureRow
                number="03"
                title="Feedback you can use"
                description="Get clear notes on what worked and what to improve."
              />
            </div>
          </section>

          <section className="rounded-[24px] border border-black/[0.04] bg-white/80 p-5">
            <div className="flex gap-3">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-[#f5f5f7] text-[#6e6e73]">
                <LockIcon />
              </span>
              <div>
                <h3 className="text-sm font-semibold">Your resume stays yours</h3>
                <p className="mt-1 text-xs leading-5 text-[#6e6e73]">
                  This version parses the file in memory and doesn’t save it to
                  the API server. Avoid uploading sensitive details you don’t
                  need for practice.
                </p>
              </div>
            </div>
          </section>
        </aside>
      </div>

      <footer className="mx-auto mt-8 max-w-5xl text-center text-xs text-[#8a8a8e]">
        Made for your practice—not a real hiring decision.
      </footer>
    </main>
  );
}

function FeatureRow({
  number,
  title,
  description,
}: {
  number: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex gap-3.5">
      <span className="pt-0.5 text-xs font-medium text-white/40">{number}</span>
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="mt-1 text-xs leading-5 text-white/55">{description}</p>
      </div>
    </div>
  );
}

function UploadIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      viewBox="0 0 20 20"
      width="20"
    >
      <path
        d="M10 13.25V3.5m0 0L6.5 7m3.5-3.5L13.5 7M4.25 12v3.25A1.75 1.75 0 0 0 6 17h8a1.75 1.75 0 0 0 1.75-1.75V12"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="16"
      viewBox="0 0 16 16"
      width="16"
    >
      <rect
        height="7.5"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.25"
        width="10"
        x="3"
        y="7"
      />
      <path
        d="M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.25"
      />
    </svg>
  );
}
