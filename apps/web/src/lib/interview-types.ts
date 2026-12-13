export type InterviewQuestion = {
  question: string;
  focus: string;
  resume_evidence: string | null;
  company_research_source_indices?: number[];
};

export type InterviewPlan = {
  role_title: string;
  role_summary: string;
  questions: InterviewQuestion[];
};

export type CompanyResearchSource = {
  title: string;
  domain: string;
  url: string;
};

export type CompanyInterviewResearch = {
  summary: string;
  sources: CompanyResearchSource[];
};

export type InterviewPlanResponse = {
  interview_id: string;
  plan: InterviewPlan;
  company_name: string | null;
  company_research: CompanyInterviewResearch | null;
};

export type TranscriptEntry = {
  role: "interviewer" | "you";
  text: string;
  created_at: string;
};

export type EvaluationEvidence = {
  answer_number: number;
  quote: string;
  observation: string;
};

export type EvaluationDimension = {
  score: number;
  summary: string;
  evidence: EvaluationEvidence[];
};

export type InterviewReport = {
  readiness:
    | "ready"
    | "practice_more"
    | "not_ready"
    | "insufficient_evidence";
  readiness_reason: string;
  overall_summary: string;
  knowledge: EvaluationDimension;
  answer_quality: EvaluationDimension;
  communication: EvaluationDimension;
  confidence: EvaluationDimension;
  strengths: string[];
  weak_areas: string[];
  practice_actions: string[];
};

export type InterviewEvaluationResponse = {
  report: InterviewReport;
  candidate_answers: number;
  planned_questions: number;
};

export type StoredInterviewSession = {
  interview_id: string;
  plan: InterviewPlan;
  company_name: string | null;
  company_research: CompanyInterviewResearch | null;
  job_description: string | null;
  duration_minutes: number;
  started_at: string | null;
  elapsed_seconds: number;
  transcript: TranscriptEntry[];
  report?: InterviewReport;
};

export function getInterviewStorageKey(interviewId: string): string {
  return `interview-coach:${interviewId}`;
}

export const INTERVIEW_STORAGE_PREFIX = "interview-coach:";
