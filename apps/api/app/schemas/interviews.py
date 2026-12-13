from typing import Literal

from pydantic import BaseModel, Field, SecretStr, field_validator, model_validator


def normalize_api_key(value: SecretStr | str | None) -> SecretStr | None:
    if isinstance(value, SecretStr):
        value = value.get_secret_value()
    if value is None:
        return None
    if not isinstance(value, str):
        return value
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 512:
        raise ValueError("The Gemini API key is too long.")
    return SecretStr(cleaned)


class InterviewPlanRequest(BaseModel):
    resume_text: str = Field(min_length=50, max_length=50_000)
    job_description: str | None = Field(default=None, max_length=20_000)
    company_name: str | None = Field(default=None, max_length=120)
    include_company_research: bool = False
    duration_minutes: Literal[2, 10, 30, 60] = 10
    api_key: SecretStr | None = None

    @field_validator("api_key", mode="before")
    @classmethod
    def clean_api_key(cls, value: SecretStr | str | None) -> SecretStr | None:
        return normalize_api_key(value)

    @field_validator("job_description")
    @classmethod
    def normalize_job_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("company_name")
    @classmethod
    def normalize_company_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_company_research(self) -> "InterviewPlanRequest":
        if self.include_company_research and (
            not self.company_name or not self.job_description
        ):
            raise ValueError(
                "Company research requires both a company name and job description."
            )
        return self


class InterviewQuestion(BaseModel):
    question: str = Field(min_length=8, max_length=500)
    focus: str = Field(min_length=2, max_length=100)
    resume_evidence: str | None = Field(default=None, max_length=500)
    company_research_source_indices: list[int] = Field(
        default_factory=list, max_length=8
    )

    @field_validator("resume_evidence")
    @classmethod
    def normalize_resume_evidence(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def require_supporting_evidence(self) -> "InterviewQuestion":
        if not self.resume_evidence and not self.company_research_source_indices:
            raise ValueError(
                "Each interview question needs resume evidence or a company research source."
            )
        return self


class InterviewPlan(BaseModel):
    role_title: str = Field(min_length=2, max_length=120)
    role_summary: str = Field(min_length=10, max_length=500)
    questions: list[InterviewQuestion] = Field(min_length=1)


class CompanyResearchSource(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    domain: str = Field(min_length=1, max_length=120)
    url: str = Field(min_length=1, max_length=2_000)


class CompanyInterviewResearch(BaseModel):
    summary: str = Field(min_length=1, max_length=5_000)
    sources: list[CompanyResearchSource] = Field(max_length=8)


class InterviewPlanResponse(BaseModel):
    interview_id: str
    plan: InterviewPlan
    company_name: str | None = None
    company_research: CompanyInterviewResearch | None = None


class LiveTokenResponse(BaseModel):
    token: str
    model: str


class LiveTokenRequest(BaseModel):
    api_key: SecretStr | None = None

    @field_validator("api_key", mode="before")
    @classmethod
    def clean_api_key(cls, value: SecretStr | str | None) -> SecretStr | None:
        return normalize_api_key(value)


class TranscriptMessage(BaseModel):
    role: Literal["interviewer", "you"]
    text: str = Field(max_length=8_000)


class InterviewEvaluationRequest(BaseModel):
    plan: InterviewPlan
    transcript: list[TranscriptMessage]
    job_description: str | None = Field(default=None, max_length=20_000)
    duration_minutes: Literal[2, 10, 30, 60] = 10
    elapsed_seconds: int = Field(default=0, ge=0)
    api_key: SecretStr | None = None

    @field_validator("api_key", mode="before")
    @classmethod
    def clean_api_key(cls, value: SecretStr | str | None) -> SecretStr | None:
        return normalize_api_key(value)

    @model_validator(mode="after")
    def enforce_context_size(self) -> "InterviewEvaluationRequest":
        transcript_size = sum(len(message.text) for message in self.transcript)
        if transcript_size > 60_000:
            raise ValueError("The interview transcript is too long to evaluate.")
        return self


class EvaluationEvidence(BaseModel):
    answer_number: int = Field(ge=1)
    quote: str = Field(min_length=3, max_length=240)
    observation: str = Field(min_length=8, max_length=300)


class EvaluationDimension(BaseModel):
    score: int = Field(ge=0, le=10)
    summary: str = Field(min_length=10, max_length=400)
    evidence: list[EvaluationEvidence] = Field(max_length=3)


class InterviewReport(BaseModel):
    readiness: Literal[
        "ready", "practice_more", "not_ready", "insufficient_evidence"
    ]
    readiness_reason: str = Field(min_length=10, max_length=400)
    overall_summary: str = Field(min_length=20, max_length=800)
    knowledge: EvaluationDimension
    answer_quality: EvaluationDimension
    communication: EvaluationDimension
    confidence: EvaluationDimension
    strengths: list[str] = Field(max_length=4)
    weak_areas: list[str] = Field(max_length=5)
    practice_actions: list[str] = Field(min_length=1, max_length=5)


class InterviewEvaluationResponse(BaseModel):
    report: InterviewReport
    candidate_answers: int
    planned_questions: int
