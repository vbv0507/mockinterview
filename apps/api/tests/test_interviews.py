import pytest
from fastapi.testclient import TestClient

from app.api.v1 import interviews as interview_routes
from app.main import app
from app.core.rate_limit import InMemoryRateLimiter
from app.schemas.interviews import (
    CompanyInterviewResearch,
    CompanyResearchSource,
    EvaluationDimension,
    EvaluationEvidence,
    InterviewPlan,
    InterviewQuestion,
    InterviewReport,
)
from app.services.gemini import GeminiNotConfiguredError
from app.services.exa_search import CompanyResearchNotConfiguredError

client = TestClient(
    app,
    headers={"X-Rate-Limit-Location": "37.7749,-122.4194"},
)


@pytest.fixture(autouse=True)
def reset_rate_limiter(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.main.rate_limiter",
        InMemoryRateLimiter(limit=5, window_seconds=600),
    )


def make_plan(question_count: int = 4) -> InterviewPlan:
    return InterviewPlan(
        role_title="Backend Developer",
        role_summary="A role focused on building reliable API services.",
        questions=[
            InterviewQuestion(
                question=f"Tell me about a project you built, question {index}.",
                focus="Project experience",
                resume_evidence="The resume lists backend API development.",
            )
            for index in range(question_count)
        ],
    )


def make_report() -> InterviewReport:
    evidence = [
        EvaluationEvidence(
            answer_number=1,
            quote="Python API",
            observation="The candidate names a relevant technical project.",
        )
    ]
    dimension = EvaluationDimension(
        score=6,
        summary="The answer includes relevant experience but little detail.",
        evidence=evidence,
    )
    return InterviewReport(
        readiness="practice_more",
        readiness_reason="Answers need more specific examples and measurable impact.",
        overall_summary="Relevant experience is present, but the answers need detail.",
        knowledge=dimension,
        answer_quality=dimension,
        communication=dimension,
        confidence=dimension,
        strengths=["Relevant backend experience."],
        weak_areas=["Add measurable results."],
        practice_actions=["Practice one project story using the STAR format."],
    )


def test_create_plan_returns_structured_plan(monkeypatch) -> None:
    captured = {}

    def generate_plan(request):
        captured["duration_minutes"] = request.duration_minutes
        return make_plan(10)

    monkeypatch.setattr(interview_routes, "generate_interview_plan", generate_plan)

    response = client.post(
        "/api/v1/interviews/plan",
        json={
            "resume_text": "Backend engineer with experience building REST APIs.",
            "job_description": "Build services with Python and PostgreSQL.",
            "duration_minutes": 30,
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["interview_id"]
    assert result["plan"]["role_title"] == "Backend Developer"
    assert len(result["plan"]["questions"]) == 10
    assert captured["duration_minutes"] == 30


def test_create_plan_requires_a_supported_duration() -> None:
    response = client.post(
        "/api/v1/interviews/plan",
        json={"resume_text": "A" * 50, "duration_minutes": 45},
    )

    assert response.status_code == 422


def test_company_research_requires_company_and_job_description() -> None:
    response = client.post(
        "/api/v1/interviews/plan",
        json={
            "resume_text": "Backend engineer with experience building REST APIs.",
            "include_company_research": True,
            "job_description": "Build backend services.",
        },
    )

    assert response.status_code == 422


def test_create_plan_returns_opted_in_company_research(monkeypatch) -> None:
    research = CompanyInterviewResearch(
        summary="Candidates describe a technical screening round.",
        sources=[
            CompanyResearchSource(
                title="Interview discussion",
                domain="reddit.com",
                url="https://reddit.com/r/cscareerquestions/example",
            )
        ],
    )
    captured = {}

    monkeypatch.setattr(
        interview_routes,
        "research_company_interviews",
        lambda company, job_description, api_key: research,
    )

    def generate_plan(request, company_research):
        captured["company_name"] = request.company_name
        captured["company_research"] = company_research
        return make_plan()

    monkeypatch.setattr(interview_routes, "generate_interview_plan", generate_plan)

    response = client.post(
        "/api/v1/interviews/plan",
        json={
            "resume_text": "Backend engineer with experience building REST APIs.",
            "company_name": "Acme",
            "job_description": "Build backend services.",
            "include_company_research": True,
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["company_name"] == "Acme"
    assert result["company_research"]["summary"] == research.summary
    assert result["company_research"]["sources"][0]["domain"] == "reddit.com"
    assert captured["company_name"] == "Acme"
    assert captured["company_research"] == research


def test_create_plan_reports_missing_exa_search_configuration(monkeypatch) -> None:
    def missing_exa_key(*_args):
        raise CompanyResearchNotConfiguredError("Set EXA_API_KEY.")

    monkeypatch.setattr(
        interview_routes, "research_company_interviews", missing_exa_key
    )

    response = client.post(
        "/api/v1/interviews/plan",
        json={
            "resume_text": "Backend engineer with experience building REST APIs.",
            "company_name": "Acme",
            "job_description": "Build backend services.",
            "include_company_research": True,
        },
    )

    assert response.status_code == 503
    assert response.json()["detail"] == "Set EXA_API_KEY."


def test_create_plan_reports_missing_gemini_configuration(monkeypatch) -> None:
    def raise_not_configured(_request):
        raise GeminiNotConfiguredError("Missing Gemini key.")

    monkeypatch.setattr(
        interview_routes, "generate_interview_plan", raise_not_configured
    )

    response = client.post(
        "/api/v1/interviews/plan",
        json={
            "resume_text": "Backend engineer with experience building REST APIs at scale."
        },
    )

    assert response.status_code == 503
    assert response.json()["detail"] == "Missing Gemini key."


def test_live_token_is_returned_without_exposing_api_key(monkeypatch) -> None:
    captured = {}

    def create_token(api_key):
        captured["api_key"] = api_key.get_secret_value()
        return "short-lived"

    monkeypatch.setattr(interview_routes, "create_live_token", create_token)

    response = client.post(
        "/api/v1/interviews/live-token",
        json={"api_key": "test-key-not-real-000"},
    )

    assert response.status_code == 200
    assert response.json()["token"] == "short-lived"
    assert response.json()["model"]
    assert "api_key" not in response.json()
    assert captured["api_key"] == "test-key-not-real-000"


def test_public_config_only_reports_if_user_key_is_required(monkeypatch) -> None:
    monkeypatch.setattr("app.main.GEMINI_API_KEY", "")

    response = client.get("/api/v1/config")

    assert response.status_code == 200
    assert response.json() == {"user_api_key_required": True}


def test_evaluate_without_candidate_answers_returns_insufficient_evidence() -> None:
    response = client.post(
        "/api/v1/interviews/evaluate",
        json={"plan": make_plan().model_dump(mode="json"), "transcript": []},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["candidate_answers"] == 0
    assert result["report"]["readiness"] == "insufficient_evidence"
    assert result["report"]["knowledge"]["score"] == 0


def test_evaluate_returns_report_and_answer_count(monkeypatch) -> None:
    monkeypatch.setattr(
        interview_routes, "evaluate_interview", lambda _request: make_report()
    )

    response = client.post(
        "/api/v1/interviews/evaluate",
        json={
            "plan": make_plan().model_dump(mode="json"),
            "transcript": [
                {"role": "you", "text": "I built a Python API."},
                {"role": "interviewer", "text": "Tell me about it."},
                {"role": "you", "text": "It served internal users."},
            ],
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["candidate_answers"] == 2
    assert result["planned_questions"] == 4
    assert result["report"]["readiness"] == "practice_more"


def test_evaluate_accepts_more_than_sixty_transcript_entries(monkeypatch) -> None:
    monkeypatch.setattr(
        interview_routes, "evaluate_interview", lambda _request: make_report()
    )

    response = client.post(
        "/api/v1/interviews/evaluate",
        json={
            "plan": make_plan().model_dump(mode="json"),
            "transcript": [
                {
                    "role": "you" if index % 2 == 0 else "interviewer",
                    "text": "I built a Python API." if index % 2 == 0 else "Tell me more.",
                }
                for index in range(70)
            ],
        },
    )

    assert response.status_code == 200
    assert response.json()["candidate_answers"] == 35


def test_evaluate_rejects_transcript_exceeding_context_limit() -> None:
    response = client.post(
        "/api/v1/interviews/evaluate",
        json={
            "plan": make_plan().model_dump(mode="json"),
            "transcript": [{"role": "you", "text": "A" * 8000} for _ in range(8)],
        },
    )

    assert response.status_code == 422
