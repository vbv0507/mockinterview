import { Navigate, Route, Routes, useParams } from "react-router-dom";

import { LiveInterview } from "@/components/live-interview";
import { ResultsReport } from "@/components/results-report";
import { ResumeWorkspace } from "@/components/resume-workspace";

export default function App() {
  return (
    <Routes>
      <Route element={<ResumeWorkspace />} path="/" />
      <Route element={<InterviewRoute />} path="/interview/:sessionId" />
      <Route element={<ResultsRoute />} path="/results/:sessionId" />
      <Route element={<Navigate replace to="/" />} path="*" />
    </Routes>
  );
}

function InterviewRoute() {
  const { sessionId } = useParams();
  return sessionId ? (
    <LiveInterview interviewId={sessionId} />
  ) : (
    <Navigate replace to="/" />
  );
}

function ResultsRoute() {
  const { sessionId } = useParams();
  return sessionId ? (
    <ResultsReport interviewId={sessionId} />
  ) : (
    <Navigate replace to="/" />
  );
}
