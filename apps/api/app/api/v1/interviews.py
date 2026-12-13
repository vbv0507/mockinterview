from uuid import uuid4

from fastapi import APIRouter, HTTPException, status

from app.schemas.interviews import (
    InterviewEvaluationRequest,
    InterviewEvaluationResponse,
    InterviewPlanRequest,
    InterviewPlanResponse,
    LiveTokenRequest,
    LiveTokenResponse,
)
from app.services.gemini import (
    GeminiNotConfiguredError,
    GeminiServiceError,
    create_live_token,
    evaluate_interview,
    generate_interview_plan,
    research_company_interviews,
)
from app.services.exa_search import (
    CompanyResearchError,
    CompanyResearchNotConfiguredError,
)
from app.core.config import GEMINI_LIVE_MODEL

router = APIRouter(prefix="/interviews", tags=["interviews"])


@router.post("/plan", response_model=InterviewPlanResponse)
def create_plan(request: InterviewPlanRequest) -> InterviewPlanResponse:
    try:
        company_research = None
        if request.include_company_research:
            company_research = research_company_interviews(
                request.company_name or "",
                request.job_description or "",
                request.api_key,
            )
        if company_research:
            plan = generate_interview_plan(request, company_research)
        else:
            plan = generate_interview_plan(request)
    except CompanyResearchNotConfiguredError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except CompanyResearchError as error:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(error),
        ) from error
    except GeminiNotConfiguredError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except GeminiServiceError as error:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(error),
        ) from error

    return InterviewPlanResponse(
        interview_id=str(uuid4()),
        plan=plan,
        company_name=request.company_name,
        company_research=company_research,
    )


@router.post("/live-token", response_model=LiveTokenResponse)
def get_live_token(request: LiveTokenRequest) -> LiveTokenResponse:
    try:
        token = create_live_token(request.api_key)
    except GeminiNotConfiguredError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except GeminiServiceError as error:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(error),
        ) from error

    return LiveTokenResponse(token=token, model=GEMINI_LIVE_MODEL)


@router.post("/evaluate", response_model=InterviewEvaluationResponse)
def evaluate_completed_interview(
    request: InterviewEvaluationRequest,
) -> InterviewEvaluationResponse:
    try:
        report = evaluate_interview(request)
    except GeminiNotConfiguredError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(error),
        ) from error
    except GeminiServiceError as error:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(error),
        ) from error

    return InterviewEvaluationResponse(
        report=report,
        candidate_answers=sum(
            message.role == "you" and bool(message.text.strip())
            for message in request.transcript
        ),
        planned_questions=len(request.plan.questions),
    )
