from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile, status

from app.schemas.resume import ResumeParseResponse
from app.services.resume_parser import (
    MAX_UPLOAD_BYTES,
    ResumeParseError,
    parse_resume,
)

router = APIRouter(prefix="/resumes", tags=["resumes"])
ALLOWED_EXTENSIONS = {".pdf", ".docx"}


@router.post("/parse", response_model=ResumeParseResponse)
async def parse_uploaded_resume(
    file: UploadFile = File(...),
) -> ResumeParseResponse:
    filename = file.filename or ""
    extension = Path(filename).suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Upload a PDF or DOCX resume.",
        )

    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file is empty.",
        )
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The resume must be 10 MB or smaller.",
        )

    try:
        text, page_count = parse_resume(content, extension)
    except ResumeParseError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(error),
        ) from error

    if not text.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="No readable text was found. Try a text-based PDF or DOCX file.",
        )

    return ResumeParseResponse(
        file_name=filename,
        resume_text=text,
        character_count=len(text),
        page_count=page_count,
    )
