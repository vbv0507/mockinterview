from types import SimpleNamespace

import pytest
from pydantic import SecretStr

from app.schemas.interviews import (
    CompanyInterviewResearch,
    CompanyResearchSource,
    EvaluationDimension,
    EvaluationEvidence,
    InterviewEvaluationRequest,
    InterviewPlan,
    InterviewPlanRequest,
    InterviewReport,
    TranscriptMessage,
)
from app.services.exa_search import CompanyExperienceResult
from app.services import gemini


def make_plan() -> InterviewPlan:
    return InterviewPlan(
        role_title="Backend Developer",
        role_summary="A role building and operating backend services.",
        questions=[
            {
                "question": f"Describe a backend project you delivered, example {index}.",
                "focus": "Project experience",
                "resume_evidence": "Backend developer with five years of API experience.",
            }
            for index in range(4)
        ],
    )


def make_report(quote: str = "Python API") -> InterviewReport:
    evidence = [
        EvaluationEvidence(
            answer_number=1,
            quote=quote,
            observation="The answer identifies relevant technical experience.",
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


def test_generate_plan_uses_structured_gemini_output(monkeypatch) -> None:
    plan = make_plan()
    captured = {}

    class FakeModels:
        def generate_content(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(text=plan.model_dump_json())

    class FakeClient:
        models = FakeModels()

        def close(self):
            captured["closed"] = True

    def make_client(**kwargs):
        captured["api_key"] = kwargs["api_key"].get_secret_value()
        return FakeClient()

    monkeypatch.setattr(gemini, "_client", make_client)
    request = InterviewPlanRequest(
        resume_text="Backend developer with five years of API experience.",
        job_description="Build Python services.",
        duration_minutes=30,
        api_key="test-key-not-real-000",
    )

    result = gemini.generate_interview_plan(request)

    assert result.role_title == "Backend Developer"
    assert captured["model"] == gemini.GEMINI_TEXT_MODEL
    assert "Build Python services." in captured["contents"]
    assert "30-minute interview" in captured["contents"]
    assert "There is no fixed question count" in captured["contents"]
    assert captured["config"]["response_mime_type"] == "application/json"
    assert captured["api_key"] == "test-key-not-real-000"
    assert captured["closed"] is True


def test_create_live_token_locks_the_configured_voice_model(monkeypatch) -> None:
    captured = {}

    class FakeAuthTokens:
        def create(self, *, config):
            captured["config"] = config
            return SimpleNamespace(name="one-time-token")

    class FakeClient:
        auth_tokens = FakeAuthTokens()

        def close(self):
            captured["closed"] = True

    def make_client(*, api_key=None, live_api=False):
        assert api_key is None
        assert live_api is True
        return FakeClient()

    monkeypatch.setattr(gemini, "_client", make_client)

    token = gemini.create_live_token()

    assert token == "one-time-token"
    constraints = captured["config"]["live_connect_constraints"]
    assert constraints["model"] == gemini.GEMINI_LIVE_MODEL
    assert constraints["config"]["response_modalities"] == ["AUDIO"]
    assert captured["config"]["uses"] == 1
    assert captured["closed"] is True


def test_generate_plan_accepts_a_flexible_number_of_questions(monkeypatch) -> None:
    class FakeModels:
        def generate_content(self, **_kwargs):
            plan = make_plan()
            return SimpleNamespace(text=plan.model_dump_json())

    class FakeClient:
        models = FakeModels()

        def close(self):
            pass

    monkeypatch.setattr(gemini, "_client", lambda **_kwargs: FakeClient())
    request = InterviewPlanRequest(resume_text="Backend developer with five years of API experience.")

    assert len(gemini.generate_interview_plan(request).questions) == 4


def test_generate_plan_uses_research_citations_and_removes_duplicate_numbering(
    monkeypatch,
) -> None:
    source = CompanyResearchSource(
        title="Cognizant GenC interview experience",
        domain="geeksforgeeks.org",
        url="https://www.geeksforgeeks.org/interview-experiences/example/",
    )
    research = CompanyInterviewResearch(
        summary="Candidates report Java OOP questions [1].",
        sources=[source],
    )
    plan = InterviewPlan(
        role_title="Cognizant GenC",
        role_summary="An entry-level software engineering role.",
        questions=[
            {
                "question": "1Could you introduce yourself and describe your background?",
                "focus": "Introduction",
                "resume_evidence": "Backend developer with five years of API experience.",
            },
            {
                "question": "2. How would you explain interfaces and abstract classes in Java?",
                "focus": "Reported Java OOP topic",
                "resume_evidence": None,
                "company_research_source_indices": [1],
            },
        ],
    )
    captured = {}

    class FakeModels:
        def generate_content(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(text=plan.model_dump_json())

    class FakeClient:
        models = FakeModels()

        def close(self):
            pass

    monkeypatch.setattr(gemini, "_client", lambda **_kwargs: FakeClient())
    request = InterviewPlanRequest(
        resume_text="Backend developer with five years of API experience.",
        job_description="Cognizant GenC position",
        duration_minutes=2,
    )

    result = gemini.generate_interview_plan(request, research)

    assert result.questions[0].question.startswith("Could you introduce")
    assert result.questions[1].question.startswith("How would you explain")
    assert result.questions[1].company_research_source_indices == [1]
    assert result.questions[1].resume_evidence is None
    assert "Cognizant GenC interview experience" in captured["contents"]
    assert source.url in captured["contents"]
    assert "role-specific primary question" in captured["contents"]


def test_generate_plan_rejects_missing_research_citation(monkeypatch) -> None:
    plan = InterviewPlan(
        role_title="Cognizant GenC",
        role_summary="An entry-level software engineering role.",
        questions=[
            {
                "question": "Explain how Java interfaces differ from abstract classes.",
                "focus": "Java OOP",
                "resume_evidence": None,
                "company_research_source_indices": [2],
            }
        ],
    )
    research = CompanyInterviewResearch(
        summary="Candidates report Java OOP questions [1].",
        sources=[
            CompanyResearchSource(
                title="GenC interview report",
                domain="reddit.com",
                url="https://reddit.com/r/example",
            )
        ],
    )

    class FakeModels:
        def generate_content(self, **_kwargs):
            return SimpleNamespace(text=plan.model_dump_json())

    class FakeClient:
        models = FakeModels()

        def close(self):
            pass

    monkeypatch.setattr(gemini, "_client", lambda **_kwargs: FakeClient())
    request = InterviewPlanRequest(
        resume_text="Backend developer with five years of API experience.",
        job_description="Cognizant GenC position",
    )

    with pytest.raises(
        gemini.GeminiServiceError,
        match="cited a company research source that was not provided",
    ):
        gemini.generate_interview_plan(request, research)


def test_company_research_summarizes_exa_results_with_source_links(
    monkeypatch,
) -> None:
    captured = {}
    results = [
        CompanyExperienceResult(
            source=CompanyResearchSource(
                title=f"{domain} interview experience",
                domain=domain,
                url=f"https://{domain}/interview-experience",
            ),
            snippets=(f"Candidate described a round on {domain}.",),
        )
        for domain in ("leetcode.com", "reddit.com", "geeksforgeeks.org")
    ]

    class FakeModels:
        def generate_content(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(
                text="Candidates report technical and behavioral rounds [1][2][3]."
            )

    class FakeClient:
        models = FakeModels()

        def close(self):
            captured["closed"] = True

    def make_client(**kwargs):
        captured["api_key"] = kwargs["api_key"].get_secret_value()
        return FakeClient()

    monkeypatch.setattr(gemini, "_client", make_client)
    monkeypatch.setattr(
        gemini,
        "search_company_interviews",
        lambda _company, _job_description: results,
    )

    research = gemini.research_company_interviews(
        "Acme",
        "Backend engineering position",
        api_key=SecretStr("test-key-not-real-000"),
    )

    assert captured["api_key"] == "test-key-not-real-000"
    assert "Acme" in captured["contents"]
    assert "Backend engineering position" in captured["contents"]
    assert "Candidate described a round on reddit.com." in captured["contents"]
    assert "Source [1]:" in captured["contents"]
    assert "Cite every factual statement with the matching source number" in captured[
        "contents"
    ]
    assert "google_search" not in captured["config"]
    assert [source.domain for source in research.sources] == [
        "leetcode.com",
        "reddit.com",
        "geeksforgeeks.org",
    ]
    assert "[1][2][3]" in research.summary
    assert captured["closed"] is True


def test_company_research_with_no_search_results_skips_gemini_summary(
    monkeypatch,
) -> None:
    class FakeClient:
        class FakeModels:
            def generate_content(self, **_kwargs):
                pytest.fail("Gemini should not be called without search results.")

        models = FakeModels()

        def close(self):
            self.closed = True

    monkeypatch.setattr(gemini, "_client", lambda **_kwargs: FakeClient())
    monkeypatch.setattr(
        gemini, "search_company_interviews", lambda _company, _job_description: []
    )

    research = gemini.research_company_interviews("Acme", "Backend role")

    assert research.sources == []
    assert "No interview experiences" in research.summary


def test_generate_plan_rejects_evidence_not_found_in_resume_or_job_description(
    monkeypatch,
) -> None:
    plan = make_plan()
    for question in plan.questions:
        question.resume_evidence = "The resume describes backend development work."

    class FakeModels:
        def generate_content(self, **_kwargs):
            return SimpleNamespace(text=plan.model_dump_json())

    class FakeClient:
        models = FakeModels()

        def close(self):
            pass

    monkeypatch.setattr(gemini, "_client", lambda **_kwargs: FakeClient())
    request = InterviewPlanRequest(
        resume_text="Backend developer with five years of API experience."
    )

    with pytest.raises(gemini.GeminiServiceError, match="could not be verified"):
        gemini.generate_interview_plan(request)


def test_evaluate_interview_verifies_evidence_against_candidate_answers(
    monkeypatch,
) -> None:
    report = make_report()
    captured = {}

    class FakeModels:
        def generate_content(self, **kwargs):
            captured.update(kwargs)
            assert kwargs["config"]["response_mime_type"] == "application/json"
            return SimpleNamespace(text=report.model_dump_json())

    class FakeClient:
        models = FakeModels()

        def close(self):
            pass

    def make_client(**kwargs):
        captured["api_key"] = kwargs["api_key"].get_secret_value()
        return FakeClient()

    monkeypatch.setattr(gemini, "_client", make_client)
    request = InterviewEvaluationRequest(
        plan=make_plan(),
        transcript=[
            TranscriptMessage(role="you", text="I built a Python API for our team."),
            TranscriptMessage(role="you", text="It supported several services."),
        ],
        duration_minutes=60,
        elapsed_seconds=240,
        api_key="test-key-not-real-000",
    )

    result = gemini.evaluate_interview(request)

    assert result.readiness == "practice_more"
    assert result.knowledge.evidence[0].quote == "Python API"
    assert "Selected duration: 60 minutes" in captured["contents"]
    assert "Actual elapsed interview time: 240 seconds" in captured["contents"]
    assert "unasked questions" in captured["contents"]
    assert captured["api_key"] == "test-key-not-real-000"


def test_evaluate_interview_rejects_unverifiable_evidence(monkeypatch) -> None:
    report = make_report(quote="I led the migration")

    class FakeModels:
        def generate_content(self, **_kwargs):
            return SimpleNamespace(text=report.model_dump_json())

    class FakeClient:
        models = FakeModels()

        def close(self):
            pass

    monkeypatch.setattr(gemini, "_client", lambda **_kwargs: FakeClient())
    request = InterviewEvaluationRequest(
        plan=make_plan(),
        transcript=[
            TranscriptMessage(role="you", text="I built a Python API for our team."),
            TranscriptMessage(role="you", text="It supported several services."),
        ],
    )

    with pytest.raises(gemini.GeminiServiceError, match="could not be verified"):
        gemini.evaluate_interview(request)
